import { NextResponse, type NextRequest } from "next/server";
import ExcelJS from "exceljs";
import { loadClosed, loadPortfolio } from "@/lib/data";
import { holdingLabel, summarize } from "@/lib/closed";
import { estimateTax, RULES, salesForTax, TAX_PROFILE_LABEL } from "@/lib/tax";

export const maxDuration = 30;

/**
 * Excel de las posiciones cerradas (para el contador): una hoja con cada posición, otra con
 * cada venta y otra con el impuesto estimado del año. `?anio=2026` limita al año; sin eso, todo.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const v = await loadPortfolio(id, { benchmark: false });
  if (!v) return NextResponse.json({ error: "No existe." }, { status: 404 });
  const yearParam = request.nextUrl.searchParams.get("anio");
  const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : null;
  const { closed: all, openRealized, meta, profile } = await loadClosed(v);
  const closed = year ? all.filter((c) => c.end.startsWith(String(year))) : all;
  const cur = v.portfolio.base_currency;
  const taxSales = salesForTax(all, openRealized, (s) => meta[s] ?? { assetType: "other", currency: null }, { baseCurrency: cur, platform: v.portfolio.platform });

  const wb = new ExcelJS.Workbook();
  wb.creator = "Carteras";
  const moneyFmt = `"${cur === "ARS" ? "$" : "US$"}" #,##0.00;[Red]-"${cur === "ARS" ? "$" : "US$"}" #,##0.00`;
  const pctFmt = "0.0%;[Red]-0.0%";
  const header = (ws: ExcelJS.Worksheet, cols: { header: string; key: string; width?: number; fmt?: string }[]) => {
    ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 14, style: c.fmt ? { numFmt: c.fmt } : undefined }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
  };

  const s1 = wb.addWorksheet("Posiciones cerradas");
  header(s1, [
    { header: "Activo", key: "symbol", width: 12 }, { header: "Nombre", key: "name", width: 26 }, { header: "Clase fiscal", key: "cls", width: 30 },
    { header: "Comprado", key: "start", width: 12 }, { header: "Vendido", key: "end", width: 12 }, { header: "Tenencia", key: "hold", width: 16 }, { header: "Días", key: "days", width: 8 },
    { header: "Cantidad", key: "quantity", width: 12 }, { header: "Costo", key: "cost", fmt: moneyFmt, width: 16 }, { header: "Venta", key: "proceeds", fmt: moneyFmt, width: 16 },
    { header: "Cobrado", key: "income", fmt: moneyFmt, width: 14 }, { header: "Comisiones", key: "fees", fmt: moneyFmt, width: 14 }, { header: "Retenciones", key: "withholding", fmt: moneyFmt, width: 14 },
    { header: "Resultado", key: "result", fmt: moneyFmt, width: 16 }, { header: "Rendimiento", key: "pct", fmt: pctFmt, width: 12 }, { header: "Anualizado", key: "annual", fmt: pctFmt, width: 12 },
    { header: `Vs ${v.benchmark.symbol}`, key: "bench", fmt: moneyFmt, width: 14 }, { header: "Observación", key: "note", width: 40 },
  ]);
  for (const c of closed) {
    const m = meta[c.symbol] ?? { assetType: c.assetType, currency: c.currency };
    const cls = taxSales.find((t) => t.symbol === c.symbol)?.cls ?? "other";
    s1.addRow({
      symbol: c.symbol, name: c.name ?? "", cls: RULES[cls].label, start: c.start, end: c.end, hold: holdingLabel(c.days), days: c.days,
      quantity: c.quantity, cost: c.cost, proceeds: c.transferredOut ? null : c.proceeds, income: c.income || null, fees: c.fees || null, withholding: c.withholding || null,
      result: c.result, pct: c.returnPct, annual: c.annualizedPct != null && c.days >= 30 ? c.annualizedPct : null, bench: c.benchmark?.diff ?? null,
      note: [c.costUnknown ? "Costo desconocido: se compró antes del historial cargado" : "", c.transferredOut ? "Transferida a otra cuenta" : "", c.inferred ? "Cierre deducido del corte siguiente (sin cantidades)" : "", m.assetType === "other" ? "" : ""].filter(Boolean).join(". "),
    });
  }
  if (closed.length) {
    const sum = summarize(closed);
    const r = s1.addRow({ symbol: "Total", cost: closed.reduce((a, c) => a + (c.cost ?? 0), 0), proceeds: closed.reduce((a, c) => a + c.proceeds, 0), income: sum.income, fees: sum.fees, withholding: sum.withholding, result: sum.result, bench: sum.benchmarkDiff });
    r.font = { bold: true };
  }

  const s2 = wb.addWorksheet("Ventas");
  header(s2, [
    { header: "Fecha de venta", key: "date", width: 14 }, { header: "Activo", key: "symbol", width: 12 }, { header: "Clase fiscal", key: "cls", width: 30 },
    { header: "Cantidad", key: "quantity", width: 12 }, { header: "Comprado desde", key: "since", width: 14 }, { header: "Venta", key: "proceeds", fmt: moneyFmt, width: 16 },
    { header: "Costo", key: "cost", fmt: moneyFmt, width: 16 }, { header: "Resultado", key: "result", fmt: moneyFmt, width: 16 }, { header: "Posición", key: "state", width: 14 },
  ]);
  const sales = [
    ...all.flatMap((c) => c.sales.map((s) => ({ c, s, state: "Cerrada" }))),
    ...openRealized.flatMap((o) => o.sales.map((s) => ({ c: { symbol: o.symbol } as { symbol: string }, s, state: "Sigue abierta" }))),
  ].filter(({ s }) => !year || s.date.startsWith(String(year))).sort((a, b) => a.s.date.localeCompare(b.s.date));
  for (const { c, s, state } of sales) {
    const cls = taxSales.find((t) => t.symbol === c.symbol && t.date === s.date)?.cls ?? "other";
    s2.addRow({ date: s.date, symbol: c.symbol, cls: RULES[cls].label, quantity: s.quantity, since: s.since, proceeds: s.proceeds, cost: s.cost, result: s.result, state });
  }

  const s3 = wb.addWorksheet("Impuesto estimado");
  const years = year ? [year] : [...new Set(sales.map(({ s }) => Number(s.date.slice(0, 4))))].sort((a, b) => b - a);
  s3.columns = [{ width: 36 }, { width: 18, style: { numFmt: moneyFmt } }, { width: 18, style: { numFmt: moneyFmt } }, { width: 18, style: { numFmt: moneyFmt } }, { width: 12 }, { width: 18, style: { numFmt: moneyFmt } }, { width: 70 }];
  s3.addRow([`Perfil: ${TAX_PROFILE_LABEL[profile]}`]).font = { bold: true };
  s3.addRow(["Estimación para conversar con el contador, no una liquidación. Alícuotas y exenciones vigentes a diciembre de 2026 para el régimen cedular de personas humanas."]);
  for (const y of years) {
    const e = estimateTax(taxSales, y, profile);
    s3.addRow([]);
    s3.addRow([`Año ${y}`, "Ganancias", "Pérdidas", "Neto", "Trato", "Impuesto", "Nota"]).font = { bold: true };
    for (const l of e.lines) s3.addRow([l.rule.label, l.gains || null, l.losses || null, l.net, l.rule.status === "gravado" ? `${Math.round((l.rule.rate ?? 0) * 100)} %` : l.rule.status === "exento" ? "Exento" : "Consultar", l.tax, l.rule.note]);
    const t = s3.addRow(["Total estimado", null, null, null, null, profile === "persona_ar" ? e.total : null, profile === "empresa" ? "Las sociedades tributan sobre su resultado contable total: el cálculo cedular no aplica." : ""]);
    t.font = { bold: true };
    for (const c of e.carryover) s3.addRow([`Quebranto de fuente ${c.source}`, null, null, c.amount, null, null, "Se puede descontar de ganancias de la misma fuente en los próximos 5 años."]);
  }

  const buf = await wb.xlsx.writeBuffer();
  const name = `Posiciones cerradas ${v.portfolio.name}${year ? ` ${year}` : ""}.xlsx`.replace(/[^\p{L}\p{N} ._-]/gu, "");
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    },
  });
}
