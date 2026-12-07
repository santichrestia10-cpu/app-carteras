import { NextResponse, type NextRequest } from "next/server";
import { loadClosed, loadPortfolio } from "@/lib/data";
import { salesForTax } from "@/lib/tax";
import { closedWorkbook } from "@/lib/closedExcel";

export const maxDuration = 30;

/** Descarga en Excel de las posiciones cerradas. `?anio=2026` limita al año; sin eso, todo. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const v = await loadPortfolio(id, { benchmark: false });
  if (!v) return NextResponse.json({ error: "No existe." }, { status: 404 });
  const yearParam = request.nextUrl.searchParams.get("anio");
  const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : null;
  const { closed: all, openRealized, meta, profile } = await loadClosed(v);
  const cur = v.portfolio.base_currency;
  const taxSales = salesForTax(all, openRealized, (s) => meta[s] ?? { assetType: "other", currency: null }, { baseCurrency: cur, platform: v.portfolio.platform });
  const wb = closedWorkbook({ portfolioName: v.portfolio.name, cur, benchmark: v.benchmark.symbol, year, profile, all, openRealized, taxSales, meta });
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
