import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import EvolutionChart from "@/components/EvolutionChart";
import AutoRefresh from "@/components/AutoRefresh";
import { loadPortfolio } from "@/lib/data";
import { date, money, moneySigned, tone } from "@/lib/format";
import { reconstruct, weeklyDates } from "@/lib/history";
import { netContributions } from "@/lib/portfolio";
import { getSeries } from "@/lib/prices";

export const metadata = { title: "Evolución" };
export const maxDuration = 60;

type Point = { date: string; value: number; contributions: number | null; benchmark: number | null; live?: boolean; source?: "corte" | "calculado" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await loadPortfolio(id);
  if (!v) notFound();
  const cur = v.portfolio.base_currency;
  const today = new Date().toISOString().slice(0, 10);
  const anchor = v.lastSnapshot;
  const firstTx = v.transactions[0]?.date ?? null;

  // Cortes guardados (documentos e historial migrado).
  const saved: Point[] = v.snapshots.filter((s) => s.total_value != null).map((s) => ({
    date: s.as_of, value: s.total_value!, contributions: s.net_contributions ?? (netContributions(v.transactions, s.as_of) || null), benchmark: s.benchmark_value, source: "corte",
  }));

  // Evolución semanal reconstruida desde los movimientos, anclada en el último corte.
  let rebuilt: Point[] = [];
  let missing: string[] = [];
  if (anchor && firstTx && firstTx < anchor.as_of) {
    const symbols = [...new Set([
      ...v.transactions.map((t) => t.symbol).filter((x): x is string => Boolean(x)),
      ...v.anchorHoldings.filter((h) => h.assetType !== "cash").map((h) => h.symbol),
    ])];
    const res = await getSeries([v.benchmark.symbol, ...symbols], firstTx, anchor.as_of);
    missing = res.missing;
    const dates = weeklyDates(firstTx, anchor.as_of, v.snapshots.map((s) => s.as_of));
    rebuilt = reconstruct({ asOf: anchor.as_of, holdings: v.anchorHoldings }, v.transactions, dates, res.series, res.series[v.benchmark.symbol])
      .map((p) => ({ date: p.date, value: p.value, contributions: p.contributions, benchmark: p.benchmark, source: "calculado" }));
  }

  // Donde hay un corte real, manda el corte; el resto, lo calculado.
  const byDate = new Map<string, Point>();
  rebuilt.forEach((p) => byDate.set(p.date, p));
  saved.forEach((p) => byDate.set(p.date, { ...p, benchmark: p.benchmark ?? byDate.get(p.date)?.benchmark ?? null }));
  const points: Point[] = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  points.push({ date: today, value: v.valuation.total, contributions: v.contributions || null, benchmark: v.benchmark.value, live: true });
  const rows = [...points].reverse();

  return (
    <main className="page with-nav">
      <TopBar title="Evolución" subtitle={v.portfolio.name} back={`/carteras/${id}`} />
      <section className="card stack">
        <h2 className="h2">Cuenta vs aportes vs {v.benchmark.symbol}</h2>
        <EvolutionChart points={points} currency={cur} benchmark={v.benchmark.symbol} />
        <p className="xs muted" style={{ margin: 0, lineHeight: 1.5 }}>
          Semana a semana, calculado con tus movimientos y el precio de cierre de cada viernes. “{v.benchmark.symbol}” es cuánto valdría
          haber invertido cada aporte en ese índice el mismo día.
        </p>
        {missing.length > 0 && (
          <p className="xs" style={{ margin: 0, color: "#b45309" }}>
            Completando precios históricos de {missing.join(", ")} (el proveedor gratis da 8 por minuto). Se actualiza solo en un minuto.
            <AutoRefresh seconds={65} />
          </p>
        )}
      </section>
      <h2 className="h2">Detalle</h2>
      <div className="card table-wrap" style={{ padding: 0, maxHeight: 420, overflowY: "auto" }}>
        <table className="table">
          <thead><tr><th>Fecha</th><th>Total</th><th>Vs aportes</th><th>Vs {v.benchmark.symbol}</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const net = r.contributions ? r.value - r.contributions : null;
              const vsB = r.benchmark != null ? r.value - r.benchmark : null;
              return (
                <tr key={r.date + (r.live ? "-ahora" : "")}>
                  <td>{r.live ? "Ahora" : date(r.date)}{r.source === "corte" && !r.live ? " ·" : ""}</td>
                  <td>{money(r.value, cur)}</td>
                  <td className={tone(net)}>{moneySigned(net, cur)}</td>
                  <td className={tone(vsB)}>{moneySigned(vsB, cur)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="xs muted" style={{ margin: 0 }}>“·” = corte cargado de un documento; el resto es calculado.</p>
    </main>
  );
}
