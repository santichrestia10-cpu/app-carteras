import Link from "next/link";
import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import Sparkline from "@/components/Sparkline";
import { colorFor } from "@/components/colors";
import { loadPortfolio } from "@/lib/data";
import { evolution } from "@/lib/evolution";
import { date, money, moneySigned, pct, tone } from "@/lib/format";
import { ASSET_TYPE_LABEL } from "@/lib/model";

export default async function Resumen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await loadPortfolio(id);
  if (!v) notFound();
  const cur = v.portfolio.base_currency;
  const val = v.valuation;
  const { points } = await evolution(v, 3);
  const empty = !v.lastSnapshot && !v.transactions.length;

  return (
    <main className="page with-nav">
      <TopBar title={v.portfolio.name} subtitle={[v.portfolio.platform, cur].filter(Boolean).join(" · ")} back="/" uploadHref={`/carteras/${id}/cargar`}
        right={<Link href={`/carteras/${id}/ajustes`} className="link-btn" style={{ padding: "0 6px" }}>Ajustes</Link>} />

      {empty ? (
        <div className="card empty">
          <p style={{ marginTop: 0 }}>Esta cartera todavía no tiene datos.</p>
          <Link href={`/carteras/${id}/cargar`} className="btn primary">Cargar documentos</Link>
        </div>
      ) : (
        <>
          <section className="card stack-sm" style={{ borderRadius: 20, padding: 20 }}>
            <span className="label">Valor total</span>
            <span className="big">{money(val.total, cur)}</span>
            {v.changeSinceLast && (
              <span className={`small strong ${tone(v.changeSinceLast.amount)}`}>
                {moneySigned(v.changeSinceLast.amount, cur)} ({pct(v.changeSinceLast.pct)}) desde el corte del {date(v.changeSinceLast.date, false)}
              </span>
            )}
            <span className="xs muted">{v.hasLivePrices ? "Precios en vivo (pueden tener demora)" : "Precios del último documento"}</span>
            <Sparkline values={points.map((p) => p.value)} label="Valor de la cuenta semana a semana hasta hoy" />
          </section>

          <div className="grid2">
            <Kpi label="Resultado vs aportes" value={v.net != null ? moneySigned(v.net, cur) : "—"} sub={v.net != null ? pct(v.netPct) : "Cargá los aportes en Movimientos"} toneValue={v.net} />
            <Kpi label="P&L no realizado" value={moneySigned(val.unrealized, cur)} sub={val.unrealizedPct != null ? `${pct(val.unrealizedPct)} sobre costo` : "Sin costos"} toneValue={val.unrealized} />
            <Kpi label="Liquidez" value={money(val.cash, cur)} sub={val.total ? `${pct(val.cash / val.total, false)} de la cartera` : ""} />
            <Kpi label={`Vs ${v.benchmark.symbol} (mismos aportes)`} value={v.benchmark.diff != null ? moneySigned(v.benchmark.diff, cur) : "—"} sub={v.benchmark.diff != null ? `${v.benchmark.symbol}: ${money(v.benchmark.value, cur)}` : "Necesita aportes e historial de precios"} toneValue={v.benchmark.diff} />
          </div>

          <section className="card stack">
            <h2 className="h2">Composición</h2>
            <div className="bar" aria-hidden="true">
              {val.byAssetType.map((g) => <div key={g.key} style={{ width: `${g.weight * 100}%`, background: colorFor(g.key) }} />)}
            </div>
            <div className="stack-sm" style={{ gap: 8 }}>
              {val.byAssetType.map((g) => (
                <div key={g.key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                  <i className="dot" style={{ background: colorFor(g.key) }} />
                  <span style={{ flex: 1 }}>{ASSET_TYPE_LABEL[g.key]}</span>
                  <span className="muted num">{money(g.value, cur)}</span>
                  <span className="num strong" style={{ width: 56, textAlign: "right" }}>{pct(g.weight, false)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="card" style={{ padding: "8px 16px" }}>
            <div className="row" style={{ alignItems: "center", padding: "8px 0" }}>
              <h2 className="h2">Principales posiciones</h2>
              <Link href={`/carteras/${id}/posiciones`} className="link-btn">Ver las {val.positions.length}</Link>
            </div>
            {val.positions.slice(0, 4).map((p) => (
              <div key={p.symbol} className="list-row">
                <span className="strong" style={{ width: 64 }}>{p.symbol}</span>
                <span className="small muted" style={{ flex: 1 }}>{pct(p.weight, false)}</span>
                <span className="num small">{money(p.value, cur)}</span>
                <span className={`num xs ${tone(p.pnlPct)}`} style={{ width: 60, textAlign: "right" }}>{pct(p.pnlPct)}</span>
              </div>
            ))}
          </section>
        </>
      )}
    </main>
  );
}

function Kpi({ label, value, sub, toneValue }: { label: string; value: string; sub?: string; toneValue?: number | null }) {
  return (
    <div className="card stack-sm" style={{ padding: 14, gap: 4 }}>
      <span className="xs muted">{label}</span>
      <span className={`kpi-val ${tone(toneValue)}`}>{value}</span>
      {sub && <span className={`xs ${toneValue != null && /[%]/.test(sub) ? tone(toneValue) : "muted"}`}>{sub}</span>}
    </div>
  );
}
