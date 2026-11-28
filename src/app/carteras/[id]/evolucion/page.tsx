import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import EvolutionChart from "@/components/EvolutionChart";
import AutoRefresh from "@/components/AutoRefresh";
import { loadPortfolio } from "@/lib/data";
import { date, money, moneySigned, tone } from "@/lib/format";
import { evolution } from "@/lib/evolution";

export const metadata = { title: "Evolución" };
export const maxDuration = 60;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await loadPortfolio(id);
  if (!v) notFound();
  const cur = v.portfolio.base_currency;
  const { points, missing, note } = await evolution(v);
  const rows = [...points].reverse();

  return (
    <main className="page wide with-nav">
      <TopBar title="Evolución" subtitle={v.portfolio.name} back={`/carteras/${id}`} />
      <div className="dash">
      <div className="dash-main">
      <section className="card stack">
        <h2 className="h2">Cuenta vs aportes vs {v.benchmark.symbol}</h2>
        <EvolutionChart points={points} currency={cur} benchmark={v.benchmark.symbol} />
        <p className="xs muted" style={{ margin: 0, lineHeight: 1.5 }}>
          Semana a semana, calculado con tus movimientos y el precio de cierre de cada viernes. “{v.benchmark.symbol}” es cuánto valdría
          haber invertido cada aporte en ese índice el mismo día.
        </p>
        {note && <p className="xs" style={{ margin: 0, color: "#b45309" }}>{note}</p>}
        {missing.length > 0 && (
          <p className="xs" style={{ margin: 0, color: "#b45309" }}>
            Completando precios históricos de {missing.join(", ")} (el proveedor gratis da 8 por minuto). Se actualiza solo en un minuto.
            <AutoRefresh seconds={65} />
          </p>
        )}
      </section>
      </div>
      <div className="dash-side">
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
      </div>
      </div>
    </main>
  );
}
