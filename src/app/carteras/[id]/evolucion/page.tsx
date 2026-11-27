import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import EvolutionChart from "@/components/EvolutionChart";
import { loadPortfolio } from "@/lib/data";
import { date, money, moneySigned, tone } from "@/lib/format";
import { netContributions } from "@/lib/portfolio";

export const metadata = { title: "Evolución" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await loadPortfolio(id);
  if (!v) notFound();
  const cur = v.portfolio.base_currency;
  const today = new Date().toISOString().slice(0, 10);
  const points = [
    ...v.snapshots.filter((s) => s.total_value != null).map((s) => ({
      date: s.as_of, value: s.total_value!, contributions: s.net_contributions ?? (netContributions(v.transactions, s.as_of) || null), benchmark: s.benchmark_value, live: false,
    })),
    { date: today, value: v.valuation.total, contributions: v.contributions || null, benchmark: v.benchmark.value, live: true },
  ];
  const rows = [...points].reverse();
  return (
    <main className="page with-nav">
      <TopBar title="Evolución" subtitle={v.portfolio.name} back={`/carteras/${id}`} />
      <section className="card stack">
        <h2 className="h2">Cuenta vs aportes vs {v.benchmark.symbol}</h2>
        <EvolutionChart points={points} currency={cur} benchmark={v.benchmark.symbol} />
        <p className="xs muted" style={{ margin: 0 }}>Cada punto es un corte cargado; el último es hoy con precios actuales. “{v.benchmark.symbol}” muestra cuánto valdría haber invertido cada aporte en ese índice el mismo día.</p>
      </section>
      <h2 className="h2">Cortes</h2>
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table">
          <thead><tr><th>Fecha</th><th>Total</th><th>Vs aportes</th><th>Vs {v.benchmark.symbol}</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const net = r.contributions ? r.value - r.contributions : null;
              const vsB = r.benchmark != null ? r.value - r.benchmark : null;
              return (
                <tr key={r.date + (r.live ? "-ahora" : "")}>
                  <td>{r.live ? "Ahora" : date(r.date)}</td>
                  <td>{money(r.value, cur)}</td>
                  <td className={tone(net)}>{moneySigned(net, cur)}</td>
                  <td className={tone(vsB)}>{moneySigned(vsB, cur)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </main>
  );
}
