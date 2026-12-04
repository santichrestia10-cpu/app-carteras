import "server-only";
/** Serie de evolución de una cartera: cortes guardados + semanas calculadas desde los movimientos. */
import type { PortfolioView } from "./data";
import { reconstruct, weeklyDates } from "./history";
import { netContributions } from "./portfolio";
import { getCryptoSeries, getSeries, isCryptoPosition } from "./prices";
import { isLocalListing } from "./fx";

export type EvoPoint = {
  date: string; value: number; contributions: number | null; benchmark: number | null;
  cash: number | null; top?: { symbol: string; value: number }[];
  live?: boolean; source?: "corte" | "calculado";
};

export async function evolution(v: PortfolioView, budget = 7): Promise<{ points: EvoPoint[]; missing: string[]; note: string | null }> {
  const today = new Date().toISOString().slice(0, 10);
  const anchor = v.lastSnapshot;
  const firstTx = v.transactions[0]?.date ?? null;
  const saved: EvoPoint[] = v.snapshots.filter((s) => s.total_value != null).map((s) => ({
    date: s.as_of, value: s.total_value!, contributions: s.net_contributions ?? (netContributions(v.transactions, s.as_of) || null), benchmark: s.benchmark_value, cash: s.cash, source: "corte",
  }));
  let rebuilt: EvoPoint[] = [];
  let missing: string[] = [];
  const base = v.portfolio.base_currency;
  // Para reconstruir hacia atrás hacen falta las cantidades de cada compra y venta.
  const reconstructible = !v.transactions.some((t) => (t.type === "buy" || t.type === "sell") && t.symbol && !t.quantity);
  if (anchor && firstTx && firstTx < anchor.as_of && reconstructible) {
    const local = new Set([
      ...v.anchorHoldings.filter((h) => isLocalListing(h.currency, base)).map((h) => h.symbol),
      ...v.transactions.filter((t) => t.symbol && isLocalListing(t.currency, base)).map((t) => t.symbol!),
    ]);
    const symbols = [...new Set([
      ...v.transactions.map((t) => t.symbol).filter((x): x is string => Boolean(x)),
      ...v.anchorHoldings.filter((h) => h.assetType !== "cash").map((h) => h.symbol),
    ])].filter((s) => !local.has(s) && /^[A-Z0-9.\-]{1,15}$/.test(s));
    // Criptos: velas de Binance; el resto, el proveedor de acciones.
    const cryptoType = new Map(v.anchorHoldings.map((h) => [h.symbol, h.assetType]));
    const crypto = symbols.filter((s) => isCryptoPosition(cryptoType.get(s), v.portfolio.platform));
    const [res, cryptoSeries] = await Promise.all([
      getSeries([v.benchmark.symbol, ...symbols.filter((s) => !crypto.includes(s))], firstTx, anchor.as_of, budget),
      getCryptoSeries(crypto, firstTx, anchor.as_of),
    ]);
    Object.assign(res.series, cryptoSeries);
    missing = res.missing;
    const dates = weeklyDates(firstTx, anchor.as_of, v.snapshots.map((s) => s.as_of));
    rebuilt = reconstruct({ asOf: anchor.as_of, holdings: v.anchorHoldings }, v.transactions, dates, res.series, res.series[v.benchmark.symbol])
      .map((p) => ({ date: p.date, value: p.value, contributions: p.contributions, benchmark: p.benchmark, cash: p.cash, top: p.top, source: "calculado" as const }));
  }
  // Donde hay un corte real, manda el corte; el resto, lo calculado.
  const byDate = new Map<string, EvoPoint>();
  rebuilt.forEach((p) => byDate.set(p.date, p));
  saved.forEach((p) => byDate.set(p.date, { ...p, benchmark: p.benchmark ?? byDate.get(p.date)?.benchmark ?? null, top: byDate.get(p.date)?.top }));
  const points = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  points.push({
    date: today, value: v.valuation.total, contributions: v.contributions || null, benchmark: v.benchmark.value, cash: v.valuation.cash, live: true,
    top: v.valuation.positions.slice(0, 3).map((p) => ({ symbol: p.symbol, value: p.value ?? 0 })),
  });
  const note = !reconstructible && firstTx
    ? "Las semanas anteriores no se pueden calcular: los movimientos de este broker no traen la cantidad de cada compra y venta. El gráfico se va armando con cada corte que subas."
    : null;
  return { points, missing, note };
}
