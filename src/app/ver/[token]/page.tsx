import SegBar from "@/components/SegBar";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SummaryChart from "@/components/SummaryChart";
import { colorFor } from "@/components/colors";
import { loadPortfolio } from "@/lib/data";
import { evolution } from "@/lib/evolution";
import { date, money, moneySigned, pct, price, qty, tone } from "@/lib/format";
import { ASSET_TYPE_LABEL, TX_TYPE_LABEL } from "@/lib/model";
import { createServiceClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Cartera compartida", robots: { index: false, follow: false } };

/**
 * Vista de solo lectura para quien recibe el link (ej. el asesor). No necesita
 * cuenta: el token identifica la cartera y se puede revocar desde Ajustes.
 * No muestra notas personales ni permite cambiar nada.
 */
export default async function Shared({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = createServiceClient();
  if (!db || !/^[a-f0-9]{24,64}$/.test(token)) notFound();
  const { data: share } = await db.from("shares").select("id, portfolio_id, revoked_at").eq("token", token).maybeSingle();
  if (!share || share.revoked_at) notFound();
  const v = await loadPortfolio(share.portfolio_id, { client: db });
  if (!v) notFound();
  await db.from("shares").update({ last_viewed_at: new Date().toISOString() }).eq("id", share.id);
  const { points } = await evolution(v, 3);
  const cur = v.portfolio.base_currency;
  const val = v.valuation;
  const recent = [...v.transactions].reverse().slice(0, 25);

  return (
    <main className="page">
      <header className="stack-sm" style={{ gap: 4 }}>
        <span className="pill" style={{ alignSelf: "flex-start" }}>Solo lectura</span>
        <span style={{ fontFamily: "var(--display)", fontSize: 24, fontWeight: 600 }}>{v.portfolio.name}</span>
        <span className="small muted">{[v.portfolio.platform, cur].filter(Boolean).join(" · ")}{v.lastSnapshot ? ` · último corte ${date(v.lastSnapshot.as_of)}` : ""}</span>
      </header>

      <section className="card stack-sm" style={{ borderRadius: 20, padding: 20 }}>
        <span className="label">Valor total</span>
        <span className="big">{money(val.total, cur)}</span>
        {val.dayChange != null && <span className={`small strong ${tone(val.dayChange)}`}>Hoy {moneySigned(val.dayChange, cur)} ({pct(val.dayChangePct)})</span>}
        <span className="xs muted">{v.hasLivePrices ? "Precios en vivo (pueden tener demora)" : "Precios del último documento"}</span>
        <SummaryChart points={points} currency={cur} benchmark={v.benchmark.symbol} />
      </section>

      <div className="grid2">
        <Kpi label="Resultado vs aportes" value={v.net != null ? moneySigned(v.net, cur) : "—"} sub={v.netPct != null ? pct(v.netPct) : ""} t={v.net} />
        <Kpi label="P&L no realizado" value={moneySigned(val.unrealized, cur)} sub={`${pct(val.unrealizedPct)} sobre costo`} t={val.unrealized} />
        <Kpi label="Liquidez" value={money(val.cash, cur)} sub={val.total ? `${pct(val.cash / val.total, false)} de la cartera` : ""} />
        <Kpi label={`Vs ${v.benchmark.symbol} (mismos aportes)`} value={v.benchmark.diff != null ? moneySigned(v.benchmark.diff, cur) : "—"} sub={v.benchmark.value != null ? `${v.benchmark.symbol}: ${money(v.benchmark.value, cur)}` : ""} t={v.benchmark.diff} />
      </div>

      <section className="card stack">
        <h2 className="h2">Composición</h2>
        <SegBar segments={val.byAssetType.map((g) => ({ key: g.key, label: ASSET_TYPE_LABEL[g.key], weight: g.weight, color: colorFor(g.key), detail: money(g.value, cur) }))} />
        {val.byAssetType.map((g) => (
          <div key={g.key} className="row small" style={{ alignItems: "center" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}><i className="dot" style={{ background: colorFor(g.key) }} />{ASSET_TYPE_LABEL[g.key]}</span>
            <span><span className="muted num">{money(g.value, cur)}</span> <b className="num" style={{ display: "inline-block", width: 56, textAlign: "right" }}>{pct(g.weight, false)}</b></span>
          </div>
        ))}
      </section>

      <h2 className="h2">Posiciones ({val.positions.length})</h2>
      <div className="stack" style={{ gap: 10 }}>
        {val.positions.map((p) => (
          <article key={p.symbol} className="card stack-sm" style={{ padding: "14px 16px", gap: 10 }}>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <div className="stack-sm" style={{ gap: 3, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <span className="strong ellipsis" style={{ fontSize: 18, fontFamily: "var(--display)" }} title={p.symbol}>{p.symbol}</span>
                  <span className="tag" style={{ flex: "none" }}><i className="dot" style={{ background: colorFor(p.assetType) }} />{ASSET_TYPE_LABEL[p.assetType]}</span>
                </div>
                <span className="xs muted ellipsis">{p.name ?? ""}</span>
              </div>
              <div className="stack-sm" style={{ gap: 4, alignItems: "flex-end", flex: "none" }}>
                <span className="strong num" style={{ fontSize: 18, fontFamily: "var(--display)" }}>{money(p.value, cur)}</span>
                {p.changePct != null && <span className={`pill ${p.changePct > 0 ? "up" : p.changePct < 0 ? "down" : ""}`}>Hoy {pct(p.changePct)}</span>}
              </div>
            </div>
            <div className="stats">
              <div><span>Cantidad</span><b className="num">{qty(p.quantity)}</b></div>
              <div><span>Precio</span><b className="num">{price(p.price, cur)}</b></div>
              <div><span>Resultado</span>{p.pnl != null ? <><b className={`num ${tone(p.pnl)}`}>{moneySigned(p.pnl, cur)}</b><em className={tone(p.pnl)}>{pct(p.pnlPct)}</em></> : <b className="muted">Sin costo</b>}</div>
            </div>
            <span className="xs muted">{pct(p.weight, false)} de la cartera{p.costBasis != null && p.quantity ? ` · precio promedio ${price(p.costBasis / p.quantity, cur)}` : ""}</span>
          </article>
        ))}
      </div>

      {recent.length > 0 && (
        <section className="card stack-sm">
          <h2 className="h2">Últimos movimientos</h2>
          {recent.map((t) => (
            <div key={t.id} className="row xs" style={{ padding: "6px 0", borderTop: "1px solid var(--line-soft)" }}>
              <span className="ellipsis"><b>{t.symbol ?? ""}</b> {TX_TYPE_LABEL[t.type]}{t.quantity && t.type !== "split" ? ` · ${qty(t.quantity)}${t.price ? ` × ${price(t.price, cur)}` : ""}` : ""}</span>
              <span style={{ flex: "none" }}><span className={tone(t.amount)}>{t.type === "split" ? "split" : money(t.amount, cur, 2)}</span> <span className="muted">{date(t.date)}</span></span>
            </div>
          ))}
        </section>
      )}
      <p className="xs muted" style={{ textAlign: "center" }}>Vista compartida desde Carteras. Los datos se actualizan solos.</p>
    </main>
  );
}

function Kpi({ label, value, sub, t }: { label: string; value: string; sub?: string; t?: number | null }) {
  return (
    <div className="card stack-sm" style={{ gap: 4, padding: 14 }}>
      <span className="xs muted">{label}</span>
      <span className={`kpi-val ${tone(t)}`}>{value}</span>
      {sub && <span className="xs muted">{sub}</span>}
    </div>
  );
}
