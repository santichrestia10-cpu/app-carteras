import SegBar from "@/components/SegBar";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import SummaryChart from "@/components/SummaryChart";
import Sheet from "@/components/Sheet";
import { PrivacyToggle } from "@/components/Privacy";
import ShareManager from "@/components/ShareManager";
import { Share } from "@/components/icons";
import { createClient } from "@/lib/supabase/server";
import { colorFor } from "@/components/colors";
import { loadPortfolio } from "@/lib/data";
import CashFlowCard from "@/components/CashFlowCard";
import { isWalletAccount, monthlyFlow } from "@/lib/cashflow";
import { evolution } from "@/lib/evolution";
import { date, money, moneySigned, pct, tone } from "@/lib/format";
import { ASSET_TYPE_LABEL, type TxType } from "@/lib/model";

export default async function Resumen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const [v, { data: shares }] = await Promise.all([
    loadPortfolio(id),
    supabase.from("shares").select("id, token, label, created_at, last_viewed_at").eq("portfolio_id", id).is("revoked_at", null).order("created_at", { ascending: false }),
  ]);
  if (!v) notFound();
  const cur = v.portfolio.base_currency;
  const val = v.valuation;
  const base = `/carteras/${id}`;
  const empty = !v.lastSnapshot && !v.transactions.length;

  // Sumas por tipo de movimiento (efecto en el efectivo).
  const sum = (...types: TxType[]) => v.transactions.filter((t) => types.includes(t.type)).reduce((s, t) => s + (t.amount ?? 0), 0);
  const count = (...types: TxType[]) => v.transactions.filter((t) => types.includes(t.type)).length;
  const deposits = sum("deposit"), withdrawals = sum("withdrawal");
  const buys = sum("buy"), sells = sum("sell");
  const income = sum("dividend", "interest"), capReturns = sum("capital_return");
  const costs = sum("tax", "fee"), other = sum("other", "transfer_in", "transfer_out");
  const flowsTotal = deposits + withdrawals + buys + sells + income + capReturns + costs + other;
  const cashGap = val.cash - flowsTotal;
  const year = new Date().getFullYear().toString();
  const incomeYear = v.transactions.filter((t) => (t.type === "dividend" || t.type === "interest") && t.date.startsWith(year)).reduce((s, t) => s + (t.amount ?? 0), 0);
  const taxYear = v.transactions.filter((t) => t.type === "tax" && t.date.startsWith(year)).reduce((s, t) => s + (t.amount ?? 0), 0);
  const withPnl = val.positions.filter((p) => p.pnl != null).sort((a, b) => (a.pnl ?? 0) - (b.pnl ?? 0));
  // "Hoy en tu cartera": lo que más se movió en el día y lo cobrado en los últimos 7 días.
  const moved = val.positions.filter((p) => p.changePct != null && p.changePct !== 0);
  const up = [...moved].filter((p) => p.changePct! > 0).sort((a, b) => b.changePct! - a.changePct!).slice(0, 3);
  const down = [...moved].filter((p) => p.changePct! < 0).sort((a, b) => a.changePct! - b.changePct!).slice(0, 3);
  const weekAgo = daysAgo(7);
  const cashedWeek = v.transactions.filter((t) => (t.type === "dividend" || t.type === "interest" || t.type === "capital_return") && t.date >= weekAgo && (t.amount ?? 0) > 0);
  const cashedWeekSum = cashedWeek.reduce((s, t) => s + (t.amount ?? 0), 0);
  const resultRest = v.net != null ? v.net - val.unrealized - income - costs : null;

  return (
    <main className="page wide with-nav with-fab">
      <TopBar title={v.portfolio.name} subtitle={[v.portfolio.platform, cur].filter(Boolean).join(" · ")} back="/" uploadHref={`${base}/cargar`}
        right={<>
          <PrivacyToggle />
          <Link href={`${base}/ajustes`} className="link-btn" style={{ padding: "0 6px" }}>Ajustes</Link>
        </>} />

      {empty ? (
        <div className="card empty">
          <p style={{ marginTop: 0 }}>Esta cartera todavía no tiene datos.</p>
          <Link href={`${base}/cargar`} className="btn primary">Cargar documentos</Link>
        </div>
      ) : (
        <div className="dash">
          <div className="dash-main">
          <section className="card stack-sm" style={{ borderRadius: 20, padding: 20 }}>
            <span className="label">Valor total</span>
            <span className="big">{money(val.total, cur)}</span>
            {v.changeSinceLast && (
              <span className={`small strong ${tone(v.changeSinceLast.amount)}`}>
                {moneySigned(v.changeSinceLast.amount, cur)} ({pct(v.changeSinceLast.pct)}) desde el corte del {date(v.changeSinceLast.date, false)}
              </span>
            )}
            <span className="xs muted">{v.hasLivePrices ? "Precios en vivo (pueden tener demora)" : "Precios del último documento"}</span>
            {/* El gráfico necesita el historial de precios (lo más lento): llega después, sin frenar el resto. */}
            <Suspense fallback={<div className="sk" style={{ height: 330 }} aria-label="Cargando el gráfico" />}>
              <ChartSection v={v} evolutionHref={`${base}/evolucion`} />
            </Suspense>
          </section>

          {/* Billeteras y bancos: lo que entró y salió de la cuenta cada mes */}
          {isWalletAccount(v.transactions) && <CashFlowCard flow={monthlyFlow(v.transactions)} currency={cur} />}

          {(val.dayChange != null || cashedWeek.length > 0) && (
            <section className="card stack">
              <div className="row" style={{ alignItems: "baseline" }}>
                <h2 className="h2">Hoy en tu cartera</h2>
                {val.dayChange != null && <span className={`strong num ${tone(val.dayChange)}`}>{moneySigned(val.dayChange, cur)} ({pct(val.dayChangePct)})</span>}
              </div>
              {(up.length > 0 || down.length > 0) && (
                <div className="grid2" style={{ gap: 14 }}>
                  <Movers title="Suben" list={up} base={base} cur={cur} />
                  <Movers title="Bajan" list={down} base={base} cur={cur} />
                </div>
              )}
              {cashedWeek.length > 0 && (
                <Link href={`${base}/movimientos?grupo=income`} className="row small tap" style={{ textDecoration: "none", color: "inherit", borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                  <span className="muted">Cobrado en los últimos 7 días · {[...new Set(cashedWeek.map((t) => t.symbol).filter(Boolean))].slice(0, 4).join(", ") || `${cashedWeek.length} pagos`}</span>
                  <span className="strong pos">{moneySigned(cashedWeekSum, cur)} ›</span>
                </Link>
              )}
              {val.dayChange == null && <span className="xs muted">Sin cotizaciones en vivo: la variación del día aparece cuando hay precios del mercado.</span>}
            </section>
          )}

          <div className="grid2">
            <Sheet title="Resultado vs aportes" card={<Kpi label="Resultado vs aportes" value={v.net != null ? moneySigned(v.net, cur) : "—"} sub={v.net == null ? "Cargá los aportes" : v.netPct != null ? pct(v.netPct) : "Se retiró más de lo aportado"} toneValue={v.net} />}>
              <p className="small muted" style={{ marginTop: 0 }}>Cuánto vale hoy la cuenta comparado con la plata que pusiste.</p>
              <KV k="Valor actual" v={money(val.total, cur)} />
              <KV k={`Aportes (${count("deposit")})`} v={money(deposits, cur)} />
              {withdrawals !== 0 && <KV k={`Retiros (${count("withdrawal")})`} v={money(withdrawals, cur)} />}
              <KV k="Resultado" v={moneySigned(v.net, cur)} cls={tone(v.net)} total />
              <h3 className="small strong" style={{ margin: "16px 0 4px" }}>De dónde sale</h3>
              <KV k="Posiciones abiertas (P&L no realizado)" v={moneySigned(val.unrealized, cur)} cls={tone(val.unrealized)} />
              <KV k="Dividendos e intereses cobrados" v={moneySigned(income, cur)} cls={tone(income)} />
              <KV k="Impuestos y comisiones" v={moneySigned(costs, cur)} cls={tone(costs)} />
              {resultRest != null && <KV k="Ventas realizadas, devoluciones de capital y otros" v={moneySigned(resultRest, cur)} cls={tone(resultRest)} />}
              <SheetLinks links={[[`${base}/cerradas`, "Ver posiciones cerradas"], [`${base}/movimientos?grupo=cash`, "Ver aportes y retiros"], [`${base}/movimientos?grupo=income`, "Ver dividendos e intereses"]]} />
            </Sheet>

            <Sheet title="P&L no realizado" card={<Kpi label="P&L no realizado" value={moneySigned(val.unrealized, cur)} sub={val.unrealizedPct != null ? `${pct(val.unrealizedPct)} sobre costo` : "Sin costos"} toneValue={val.unrealized} />}>
              <p className="small muted" style={{ marginTop: 0 }}>Ganancia o pérdida de las posiciones abiertas, contra lo que pagaste por ellas.</p>
              <KV k="Valor de las posiciones" v={money(val.invested, cur)} />
              <KV k="Costo" v={money(val.cost, cur)} />
              <KV k="P&L no realizado" v={`${moneySigned(val.unrealized, cur)} (${pct(val.unrealizedPct)})`} cls={tone(val.unrealized)} total />
              <h3 className="small strong" style={{ margin: "16px 0 4px" }}>Por posición</h3>
              {withPnl.map((p) => (
                <Link key={p.symbol} href={`${base}/posiciones?ver=${encodeURIComponent(p.symbol)}`} className="kv tap" style={{ textDecoration: "none", color: "inherit" }}>
                  <span><b>{p.symbol}</b> <span className="xs muted">{pct(p.pnlPct)}</span></span><span className={tone(p.pnl)}>{moneySigned(p.pnl, cur)}</span>
                </Link>
              ))}
              <SheetLinks links={[[`${base}/posiciones?orden=pct_asc`, "Ver posiciones"]]} />
            </Sheet>

            <Sheet title="Liquidez" card={<Kpi label="Liquidez" value={money(val.cash, cur)} sub={val.total ? `${pct(val.cash / val.total, false)} de la cartera` : ""} />}>
              <p className="small muted" style={{ marginTop: 0 }}>Cómo se llegó al efectivo de hoy, sumando todos los movimientos.</p>
              <KV k="Aportes y retiros" v={moneySigned(deposits + withdrawals, cur)} cls={tone(deposits + withdrawals)} />
              <KV k={`Compras (${count("buy")})`} v={moneySigned(buys, cur)} cls={tone(buys)} />
              <KV k={`Ventas (${count("sell")})`} v={moneySigned(sells, cur)} cls={tone(sells)} />
              <KV k="Dividendos e intereses" v={moneySigned(income, cur)} cls={tone(income)} />
              {capReturns !== 0 && <KV k="Devoluciones de capital" v={moneySigned(capReturns, cur)} cls={tone(capReturns)} />}
              <KV k="Impuestos y comisiones" v={moneySigned(costs, cur)} cls={tone(costs)} />
              {Math.abs(other) >= 1 && <KV k="Otros movimientos" v={moneySigned(other, cur)} cls={tone(other)} />}
              {Math.abs(cashGap) >= 1 && <KV k="Intereses del money market y diferencias no informadas" v={moneySigned(cashGap, cur)} cls={tone(cashGap)} />}
              <KV k="Efectivo hoy" v={money(val.cash, cur)} total />
              <SheetLinks links={[[`${base}/movimientos`, "Ver todos los movimientos"]]} />
            </Sheet>

            <Sheet title={`Vs ${v.benchmark.symbol}`} card={<Kpi label={`Vs ${v.benchmark.symbol} (mismos aportes)`} value={v.benchmark.diff != null ? moneySigned(v.benchmark.diff, cur) : "—"} sub={v.benchmark.diff != null ? `${v.benchmark.symbol}: ${money(v.benchmark.value, cur)}` : "Necesita aportes"} toneValue={v.benchmark.diff} />}>
              <p className="small muted" style={{ marginTop: 0 }}>Qué hubiera pasado si cada aporte se invertía en {v.benchmark.symbol} el mismo día.</p>
              <KV k="Aportes netos" v={money(v.contributions, cur)} />
              <KV k={`Valor en ${v.benchmark.symbol}`} v={`${money(v.benchmark.value, cur)} (${pct(v.benchmark.value != null && v.contributions ? v.benchmark.value / v.contributions - 1 : null)})`} />
              <KV k="Valor real de la cuenta" v={`${money(val.total, cur)}${v.netPct != null ? ` (${pct(v.netPct)})` : ""}`} />
              <KV k="Diferencia" v={moneySigned(v.benchmark.diff, cur)} cls={tone(v.benchmark.diff)} total />
              <SheetLinks links={[[`${base}/evolucion`, "Ver la comparación semana a semana"]]} />
            </Sheet>
          </div>

          </div>
          <div className="dash-side">
          <Link href={`${base}/movimientos?grupo=income`} className="card card-link row tap" style={{ alignItems: "center" }}>
            <div className="stack-sm" style={{ gap: 2 }}>
              <span className="xs muted">Dividendos e intereses {year}</span>
              <span className="kpi-val pos">{moneySigned(incomeYear, cur)}</span>
            </div>
            <div className="stack-sm" style={{ gap: 2, textAlign: "right" }}>
              <span className="xs muted">Retenciones {year}</span>
              <span className="small strong neg">{moneySigned(taxYear, cur)}</span>
            </div>
          </Link>

          <section className="card stack">
            <h2 className="h2">Composición</h2>
            <SegBar segments={val.byAssetType.map((g) => ({ key: g.key, label: ASSET_TYPE_LABEL[g.key], weight: g.weight, color: colorFor(g.key), detail: money(g.value, cur) }))} />
            <div className="stack-sm" style={{ gap: 0 }}>
              {val.byAssetType.map((g) => (
                <Link key={g.key} href={g.key === "cash" ? `${base}/movimientos` : `${base}/posiciones?tipo=${g.key}`} className="tap"
                  style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, padding: "9px 0", textDecoration: "none", color: "inherit" }}>
                  <i className="dot" style={{ background: colorFor(g.key) }} />
                  <span style={{ flex: 1 }}>{ASSET_TYPE_LABEL[g.key]}</span>
                  <span className="muted num">{money(g.value, cur)}</span>
                  <span className="num strong" style={{ width: 56, textAlign: "right" }}>{pct(g.weight, false)}</span>
                  <span className="muted" aria-hidden="true">›</span>
                </Link>
              ))}
            </div>
          </section>

          <section className="card" style={{ padding: "8px 16px" }}>
            <div className="row" style={{ alignItems: "center", padding: "8px 0" }}>
              <h2 className="h2">Principales posiciones</h2>
              <Link href={`${base}/posiciones`} className="link-btn">Ver las {val.positions.length}</Link>
            </div>
            {val.positions.slice(0, 5).map((p) => (
              <Link key={p.symbol} href={`${base}/posiciones?ver=${encodeURIComponent(p.symbol)}`} className="list-row tap" style={{ textDecoration: "none", color: "inherit" }}>
                <span className="strong ellipsis" style={{ flex: 1 }} title={p.symbol}>{p.symbol}</span>
                <span className="small muted num" style={{ flex: "none", width: 52, textAlign: "right" }}>{pct(p.weight, false)}</span>
                <span className="num small" style={{ flex: "none", minWidth: 76, textAlign: "right" }}>{money(p.value, cur)}</span>
                <span className={`num xs ${tone(p.pnlPct)}`} style={{ width: 60, textAlign: "right" }}>{pct(p.pnlPct)}</span>
              </Link>
            ))}
          </section>
          </div>
        </div>
      )}
      {!empty && (
        <Sheet title="Compartir la cartera" className="share-fab" style={{ width: "auto", padding: "0 16px 0 14px", gap: 8 }}
          card={<><Share size={18} /><span>Compartir</span>{(shares?.length ?? 0) > 0 && <i className="badge-dot" aria-hidden="true" />}</>}>
          <ShareManager portfolioId={id} shares={shares ?? []} bare />
        </Sheet>
      )}
    </main>
  );
}

function daysAgo(n: number) {
  return new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
}

function Movers({ title, list, base, cur }: { title: string; list: { symbol: string; changePct: number | null; dayChange: number | null }[]; base: string; cur: string }) {
  return (
    <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
      <span className="xs muted">{title}</span>
      {list.length === 0 && <span className="small muted">—</span>}
      {list.map((p) => (
        <Link key={p.symbol} href={`${base}/posiciones?ver=${encodeURIComponent(p.symbol)}`} className="tap" style={{ display: "flex", justifyContent: "space-between", gap: 6, padding: "5px 0", textDecoration: "none", color: "inherit" }}>
          <span className="strong small ellipsis">{p.symbol}</span>
          <span className={`small strong ${tone(p.changePct)}`} title={moneySigned(p.dayChange, cur)}>{pct(p.changePct)}</span>
        </Link>
      ))}
    </div>
  );
}

function Kpi({ label, value, sub, toneValue }: { label: string; value: string; sub?: string; toneValue?: number | null }) {
  return (
    <>
      <span className="xs muted row" style={{ width: "100%" }}><span>{label}</span><span aria-hidden="true">›</span></span>
      <span className={`kpi-val ${tone(toneValue)}`}>{value}</span>
      {sub && <span className={`xs ${toneValue != null && /[%]/.test(sub) ? tone(toneValue) : "muted"}`}>{sub}</span>}
    </>
  );
}

function KV({ k, v, cls = "", total }: { k: string; v: string; cls?: string; total?: boolean }) {
  return <div className={`kv${total ? " total" : ""}`}><span>{k}</span><span className={cls}>{v}</span></div>;
}

function SheetLinks({ links }: { links: [string, string][] }) {
  return (
    <div className="stack-sm" style={{ marginTop: 16, gap: 8 }}>
      {links.map(([href, label]) => <Link key={href} href={href} className="btn block">{label}</Link>)}
    </div>
  );
}

async function ChartSection({ v, evolutionHref }: { v: NonNullable<Awaited<ReturnType<typeof loadPortfolio>>>; evolutionHref: string }) {
  const { points } = await evolution(v, 3);
  return <SummaryChart points={points} currency={v.portfolio.base_currency} benchmark={v.benchmark.symbol} evolutionHref={evolutionHref} />;
}
