import "server-only";
/** Serie de evolución de una cartera: cortes guardados + semanas calculadas desde los movimientos. */
import type { PortfolioView } from "./data";
import { reconstruct, weeklyDates } from "./history";
import { netContributions } from "./portfolio";
import { getSeries } from "./prices";

export type EvoPoint = {
  date: string; value: number; contributions: number | null; benchmark: number | null;
  cash: number | null; top?: { symbol: string; value: number }[];
  live?: boolean; source?: "corte" | "calculado";
};

export async function evolution(v: PortfolioView, budget = 7): Promise<{ points: EvoPoint[]; missing: string[] }> {
  const today = new Date().toISOString().slice(0, 10);
  const anchor = v.lastSnapshot;
  const firstTx = v.transactions[0]?.date ?? null;
  const saved: EvoPoint[] = v.snapshots.filter((s) => s.total_value != null).map((s) => ({
    date: s.as_of, value: s.total_value!, contributions: s.net_contributions ?? (netContributions(v.transactions, s.as_of) || null), benchmark: s.benchmark_value, cash: s.cash, source: "corte",
  }));
  let rebuilt: EvoPoint[] = [];
  let missing: string[] = [];
  if (anchor && firstTx && firstTx < anchor.as_of) {
    const symbols = [...new Set([
      ...v.transactions.map((t) => t.symbol).filter((x): x is string => Boolean(x)),
      ...v.anchorHoldings.filter((h) => h.assetType !== "cash").map((h) => h.symbol),
    ])];
    const res = await getSeries([v.benchmark.symbol, ...symbols], firstTx, anchor.as_of, budget);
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
  return { points, missing };
}
