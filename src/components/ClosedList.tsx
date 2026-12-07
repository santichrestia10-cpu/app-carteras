"use client";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { ASSET_TYPE_LABEL } from "@/lib/model";
import { holdingLabel, summarize, type ClosedPosition, type OpenRealized } from "@/lib/closed";
import { date, money, moneySigned, pct, qty, tone } from "@/lib/format";
import { colorFor } from "./colors";
import TaxCard from "./TaxCard";
import type { LossCandidate, SaleForTax, TaxProfile } from "@/lib/tax";
import OpeningCostForm from "./OpeningCostForm";
import { Download } from "./icons";

type Col = "symbol" | "end" | "days" | "cost" | "proceeds" | "result" | "annual" | "bench";
const COLS: { k: Col; label: string; get: (c: ClosedPosition) => number | string | null; wide?: boolean }[] = [
  { k: "symbol", label: "Activo", get: (c) => c.symbol },
  { k: "end", label: "Vendido el", get: (c) => c.end },
  { k: "days", label: "Tenencia", get: (c) => c.days },
  { k: "cost", label: "Costo", get: (c) => c.cost },
  { k: "proceeds", label: "Venta", get: (c) => c.proceeds },
  { k: "result", label: "Resultado", get: (c) => c.result },
  { k: "annual", label: "Anualizado", get: (c) => c.annualizedPct, wide: true },
  { k: "bench", label: "Vs índice", get: (c) => c.benchmark?.diff ?? null, wide: true },
];
const PAGE = 25;
/** Operaciones chicas (premios, airdrops): se agrupan para no tapar las que importan. */
const isTiny = (c: ClosedPosition) => Math.abs(c.proceeds) < 1 && (c.cost == null || Math.abs(c.cost) < 1) && Math.abs(c.income) < 1;
/** Montos chicos con centavos; los demás, redondeados. */
const fmt = (v: number | null | undefined, cur: string) => (v != null && Math.abs(v) < 10 && v !== 0 ? money(v, cur, 2) : money(v, cur));
const fmtSigned = (v: number | null | undefined, cur: string) => (v != null && Math.abs(v) < 10 && v !== 0 ? `${v > 0 ? "+" : "−"}${money(Math.abs(v), cur, 2)}` : moneySigned(v, cur));
const dayBefore = (d: string) => new Date(Date.parse(d) - 86400_000).toISOString().slice(0, 10);
/** Nombre del activo o su tipo; nada si no se sabe. */
const sub = (c: ClosedPosition) => c.name ?? (c.assetType !== "other" ? ASSET_TYPE_LABEL[c.assetType] : "");

export default function ClosedList({ closed, openRealized, currency, benchmark, portfolioId, initialOpen = null, taxSales, taxProfile, incomeByYear, candidates = [] }: {
  closed: ClosedPosition[]; openRealized: OpenRealized[]; currency: string; benchmark: string; portfolioId: string; initialOpen?: string | null;
  taxSales: SaleForTax[]; taxProfile: TaxProfile; incomeByYear: Record<string, number>; candidates?: LossCandidate[];
}) {
  const [year, setYear] = useState<number | null>(null);
  const first = initialOpen ? closed.find((c) => c.symbol === initialOpen) : null;
  const [open, setOpen] = useState<string | null>(first ? `${first.symbol}|${first.end}` : null);
  const [tsort, setTsort] = useState<{ k: Col; desc: boolean }>({ k: "end", desc: true });
  const [limit, setLimit] = useState(PAGE);
  const [showTiny, setShowTiny] = useState(false);
  const years = useMemo(() => summarize(closed).years, [closed]);
  const ofYear = useMemo(() => (year == null ? closed : closed.filter((c) => c.end.startsWith(String(year)))), [closed, year]);
  const tiny = useMemo(() => ofYear.filter(isTiny), [ofYear]);
  const list = useMemo(() => (showTiny || tiny.length < 3 ? ofYear : ofYear.filter((c) => !isTiny(c))), [ofYear, tiny, showTiny]);
  const s = useMemo(() => summarize(ofYear), [ofYear]);
  const key = (c: ClosedPosition) => `${c.symbol}|${c.end}`;
  const tableRows = useMemo(() => {
    const get = COLS.find((c) => c.k === tsort.k)!.get;
    return [...list].sort((a, b) => {
      const x = get(a), y = get(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      const d = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
      return tsort.desc ? -d : d;
    });
  }, [list, tsort]);
  const base = `/carteras/${portfolioId}`;

  if (!closed.length && !openRealized.length) {
    return (
      <div className="card empty stack-sm">
        <span>Todavía no cerraste ninguna posición.</span>
        <span className="small muted">Cuando vendas todo lo que tenés de un activo, va a aparecer acá con cuánto ganaste o perdiste y cuánto tiempo lo tuviste.</span>
      </div>
    );
  }

  const withBench = list.filter((c) => c.benchmark);
  return (
    <>
      {years.length > 1 && (
        <div className="chips" role="group" aria-label="Año de la venta">
          <button type="button" className="chip" aria-pressed={year == null} onClick={() => setYear(null)}>Todo</button>
          {years.map((y) => <button key={y} type="button" className="chip" aria-pressed={year === y} onClick={() => setYear(year === y ? null : y)}>{y}</button>)}
        </div>
      )}

      {list.length > 0 && (
        <section className="card stack" aria-label="Resumen de lo realizado">
          <div className="row" style={{ alignItems: "flex-start" }}>
            <div className="stack-sm" style={{ gap: 2 }}>
              <span className="xs muted" style={{ letterSpacing: ".04em", textTransform: "uppercase" }}>Resultado realizado{year ? ` ${year}` : ""}</span>
              <span className={`big ${tone(s.result)}`} style={{ fontSize: 30 }}>{moneySigned(s.result, currency)}</span>
              <span className="small muted">
                {s.known} {s.known === 1 ? "posición cerrada" : "posiciones cerradas"}
                {s.known > 0 && <> · <span className="pos">{s.wins} con ganancia</span> · <span className="neg">{s.losses} con pérdida</span></>}
                {s.unknown > 0 && <> · {s.unknown} sin costo conocido</>}
              </span>
            </div>
            <a href={`/api/carteras/${portfolioId}/cerradas.xlsx${year ? `?anio=${year}` : ""}`} className="btn" style={{ height: 40, flex: "none" }} download>
              <Download size={18} /><span className="small">Excel</span>
            </a>
          </div>
          <div className="grid2 closed-kpis">
            <Mini label="Mejor" value={s.best && s.best.result! > 0 ? `${s.best.symbol} ${moneySigned(s.best.result, currency)}` : "—"} t={s.best && s.best.result! > 0 ? s.best.result : null} />
            <Mini label="Peor" value={s.worst && s.worst.result! < 0 ? `${s.worst.symbol} ${moneySigned(s.worst.result, currency)}` : "—"} t={s.worst && s.worst.result! < 0 ? s.worst.result : null} />
            <Mini label="Tenencia promedio" value={s.avgDays != null ? holdingLabel(s.avgDays) : "—"} />
            <Mini label="Cobrado mientras tanto" value={moneySigned(s.income, currency)} t={s.income} sub="dividendos, cupones" />
            <Mini label="Comisiones" value={s.fees ? money(s.fees, currency) : "—"} />
            <Mini label={`Vs ${benchmark}`} value={s.benchmarkDiff != null ? moneySigned(s.benchmarkDiff, currency) : "—"} t={s.benchmarkDiff} sub={withBench.length && withBench.length < list.length ? `en ${withBench.length} de ${list.length}` : "el mismo dinero, el mismo tiempo"} />
          </div>
        </section>
      )}

      {/* Compu: tabla */}
      {list.length > 0 && (
        <div className="card table-wrap pos-table closed-table" style={{ padding: 0 }}>
          <table className="table">
            <thead>
              <tr>
                {COLS.map((c) => (
                  <th key={c.k} className={c.wide ? "wide-only" : undefined} aria-sort={tsort.k === c.k ? (tsort.desc ? "descending" : "ascending") : undefined}>
                    <button type="button" className="th-sort" onClick={() => setTsort({ k: c.k, desc: tsort.k === c.k ? !tsort.desc : c.k !== "symbol" })}>
                      {c.label}<span aria-hidden="true" className="th-arrow">{tsort.k === c.k ? (tsort.desc ? "↓" : "↑") : ""}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.slice(0, limit).map((c) => (
                <Fragment key={key(c)}>
                  <tr className={`pos-row${open === key(c) ? " open" : ""}`} onClick={() => setOpen(open === key(c) ? null : key(c))}>
                    <td>
                      <button type="button" className="pos-name" aria-expanded={open === key(c)} onClick={(e) => { e.stopPropagation(); setOpen(open === key(c) ? null : key(c)); }}>
                        <i className="dot" style={{ background: colorFor(c.assetType) }} title={ASSET_TYPE_LABEL[c.assetType]} />
                        <span className="stack-sm" style={{ gap: 1, minWidth: 0 }}>
                          <b>{c.symbol}</b>
                          {sub(c) && <span className="xs muted ellipsis pos-sub">{sub(c)}</span>}
                        </span>
                      </button>
                    </td>
                    <td><span className="stack-sm" style={{ gap: 0, alignItems: "flex-end" }}><span className="xs muted">{date(c.start)} →</span><span>{date(c.end)}</span></span></td>
                    <td>{holdingLabel(c.days)}</td>
                    <td>{c.cost != null ? fmt(c.cost, currency) : <span className="muted">desconocido</span>}</td>
                    <td>{c.transferredOut ? <span className="muted">transferida</span> : fmt(c.proceeds, currency)}</td>
                    <td>
                      {c.result != null
                        ? <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end" }}><span className={`strong ${tone(c.result)}`}>{fmtSigned(c.result, currency)}</span><span className={`xs ${tone(c.result)}`}>{c.returnPct != null ? pct(c.returnPct) : ""}{c.income ? ` · cobrado ${moneySigned(c.income, currency)}` : ""}</span></span>
                        : <span className="muted">{c.transferredOut ? "Transferida" : "Sin costo conocido"}</span>}
                    </td>
                    <td className={`wide-only ${tone(c.annualizedPct)}`}>{c.annualizedPct != null && c.days >= 90 ? `${pct(c.annualizedPct)}` : "—"}</td>
                    <td className={`wide-only ${tone(c.benchmark?.diff)}`}>{c.benchmark ? moneySigned(c.benchmark.diff, currency) : "—"}</td>
                  </tr>
                  {open === key(c) && (
                    <tr className="pos-detail-row"><td colSpan={COLS.length}><Detail c={c} currency={currency} benchmark={benchmark} base={base} portfolioId={portfolioId} /></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            {list.length > 1 && (
              <tfoot>
                <tr>
                  <td className="strong">Total · {list.length} posiciones</td>
                  <td /><td />
                  <td>{money(list.reduce((a, c) => a + (c.cost ?? 0), 0), currency)}</td>
                  <td>{money(list.reduce((a, c) => a + c.proceeds, 0), currency)}</td>
                  <td>
                    <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end" }}><span className={`strong ${tone(s.result)}`}>{moneySigned(s.result, currency)}</span>{s.income !== 0 && <span className={`xs ${tone(s.income)}`}>cobrado {moneySigned(s.income, currency)}</span>}</span>
                  </td>
                  <td className="wide-only" />
                  <td className={`wide-only ${tone(s.benchmarkDiff)}`}>{s.benchmarkDiff != null ? moneySigned(s.benchmarkDiff, currency) : "—"}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* Celular: tarjetas */}
      <div className="stack cards-grid pos-cards" style={{ gap: 10 }}>
        {tableRows.slice(0, limit).map((c) => (
          <article key={key(c)} className={`card stack-sm${open === key(c) ? " selected" : ""}`} style={{ padding: "14px 16px" }}>
            <button type="button" onClick={() => setOpen(open === key(c) ? null : key(c))} aria-expanded={open === key(c)}
              style={{ all: "unset", cursor: "pointer", display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
              <div className="row" style={{ alignItems: "flex-start" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <i className="dot" style={{ background: colorFor(c.assetType) }} />
                  <span className="stack-sm" style={{ gap: 1, minWidth: 0 }}>
                    <b style={{ fontFamily: "var(--display)", fontSize: 15 }}>{c.symbol}</b>
                    {sub(c) && <span className="xs muted ellipsis">{sub(c)}</span>}
                  </span>
                </span>
                <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end", flex: "none" }}>
                  <span className={`strong ${tone(c.result)}`}>{c.result != null ? fmtSigned(c.result, currency) : c.transferredOut ? "Transferida" : "Sin costo conocido"}</span>
                  {c.returnPct != null && <span className={`xs ${tone(c.result)}`}>{pct(c.returnPct)}</span>}
                </span>
              </div>
              <span className="xs muted">{date(c.start)} → {date(c.end)} · {holdingLabel(c.days)}</span>
            </button>
            {open === key(c) && <Detail c={c} currency={currency} benchmark={benchmark} base={base} portfolioId={portfolioId} />}
          </article>
        ))}
      </div>
      {list.length > limit && (
        <button type="button" className="btn block" onClick={() => setLimit(limit + PAGE)}>Ver {Math.min(PAGE, list.length - limit)} más</button>
      )}
      {tiny.length >= 3 && (
        <button type="button" className="card row tap" style={{ width: "100%", textAlign: "left", font: "inherit", color: "inherit", cursor: "pointer", alignItems: "center" }} onClick={() => setShowTiny(!showTiny)} aria-expanded={showTiny}>
          <span className="stack-sm" style={{ gap: 2 }}>
            <span className="small strong">{tiny.length} operaciones chicas{showTiny ? "" : " (ocultas)"}</span>
            <span className="xs muted">Premios, airdrops y restos de menos de {money(1, currency)} cada uno{tiny.some((c) => c.result == null) ? ` · ${tiny.filter((c) => c.result == null).length} sin costo conocido` : ""}</span>
          </span>
          <span className={`small strong ${tone(tiny.reduce((a, c) => a + (c.result ?? 0), 0))}`}>{fmtSigned(tiny.reduce((a, c) => a + (c.result ?? 0), 0), currency)} {showTiny ? "· ocultar" : "· ver"}</span>
        </button>
      )}

      {(year ?? years[0]) != null && (
        <TaxCard portfolioId={portfolioId} sales={taxSales} year={year ?? years[0]} initialProfile={taxProfile} currency={currency} income={incomeByYear[String(year ?? years[0])] ?? 0} candidates={candidates} />
      )}

      {openRealized.length > 0 && (
        <section className="card stack-sm" aria-label="Ventas parciales">
          <h2 className="h2" style={{ margin: 0 }}>Ventas parciales de posiciones abiertas</h2>
          <p className="small muted" style={{ margin: 0 }}>Vendiste una parte y seguís teniendo el resto. Lo realizado hasta ahora:</p>
          {openRealized.map((o) => (
            <Link key={o.symbol} href={`${base}/posiciones?ver=${encodeURIComponent(o.symbol)}`} className="kv tap" style={{ textDecoration: "none", color: "inherit" }}>
              <span><b>{o.symbol}</b> <span className="xs muted">· {o.sales.length} {o.sales.length === 1 ? "venta" : "ventas"}</span></span>
              <span className={`strong ${tone(o.result)}`}>{o.result != null ? moneySigned(o.result, currency) : <span className="muted xs">sin cantidades, no se puede calcular</span>}</span>
            </Link>
          ))}
        </section>
      )}
    </>
  );
}

function Mini({ label, value, t, sub }: { label: string; value: string; t?: number | null; sub?: string }) {
  return (
    <div className="stack-sm" style={{ gap: 2 }}>
      <span className="xs muted">{label}</span>
      <span className={`strong ${tone(t)}`} style={{ fontSize: 14 }}>{value}</span>
      {sub && <span className="xs muted">{sub}</span>}
    </div>
  );
}

function Detail({ c, currency, benchmark, base, portfolioId }: { c: ClosedPosition; currency: string; benchmark: string; base: string; portfolioId: string }) {
  const net = c.result != null ? c.result + c.withholding : null;
  return (
    <div className="stack-sm closed-detail" style={{ paddingTop: 6 }}>
      <div className="closed-detail-grid">
        <div>
          <KV k={`Compras (${c.buys})`} v={c.cost != null ? fmt(c.cost, currency) : "Costo desconocido"} />
          <KV k={`Ventas (${c.sales.length})${c.quantity ? ` · ${qty(c.quantity)}` : ""}`} v={c.transferredOut ? "Transferida a otra cuenta" : fmt(c.proceeds, currency)} />
          {c.income !== 0 && <KV k="Cobrado (dividendos, cupones)" v={fmtSigned(c.income, currency)} cls={tone(c.income)} />}
          {c.fees !== 0 && <KV k="Comisiones" v={fmt(c.fees, currency)} />}
          <KV k="Resultado" v={c.result != null ? `${fmtSigned(c.result, currency)}${c.returnPct != null ? ` (${pct(c.returnPct)})` : ""}` : "—"} cls={tone(c.result)} total />
          {Math.abs(c.withholding) >= 0.005 && <KV k="Retenciones de impuestos" v={fmtSigned(c.withholding, currency)} cls={tone(c.withholding)} />}
          {Math.abs(c.withholding) >= 0.5 && net != null && <KV k="Neto en el bolsillo" v={fmtSigned(net, currency)} cls={tone(net)} total />}
        </div>
        <div>
          <KV k="Tenencia" v={c.days >= 31 ? `${holdingLabel(c.days)} (${c.days} días)` : holdingLabel(c.days)} />
          {c.annualizedPct != null && c.days >= 90 && <KV k="Rendimiento anualizado" v={`${pct(c.annualizedPct)} por año`} cls={tone(c.annualizedPct)} />}
          {c.benchmark && <KV k={`El mismo dinero en ${benchmark}`} v={`${moneySigned(c.benchmark.result, currency)} → ${moneySigned(c.benchmark.diff, currency)} ${c.benchmark.diff >= 0 ? "mejor" : "peor"}`} cls={tone(c.benchmark.diff)} />}
          {c.sales.length > 1 && (
            <div className="stack-sm" style={{ paddingTop: 8 }}>
              <span className="xs muted">Cada venta</span>
              {c.sales.map((s, i) => (
                <div key={i} className="row small" style={{ gap: 8 }}>
                  <span className="muted">{date(s.date)}{s.quantity ? ` · ${qty(s.quantity)}` : ""}</span>
                  <span>{fmt(s.proceeds, currency)}{s.result != null && <span className={`xs ${tone(s.result)}`}> ({fmtSigned(s.result, currency)})</span>}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {c.costUnknown && (
        <div className="stack-sm" style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 12, padding: 12 }}>
          <p className="xs" style={{ margin: 0, color: "var(--warn-text)" }}>Parte de lo vendido se compró antes del historial cargado y no se conoce su costo. Si sabés cuánto pagaste, cargalo y el resultado se calcula solo.</p>
          <OpeningCostForm portfolioId={portfolioId} symbol={c.symbol} defaultDate={dayBefore(c.start)} maxDate={c.sales[0]?.date ?? c.end} defaultQuantity={c.quantity} currency={currency} />
        </div>
      )}
      {c.inferred && <p className="xs muted" style={{ margin: 0 }}>El broker no informa cantidades: el cierre se dedujo del corte siguiente, donde el activo ya no figura.</p>}
      <Link href={`${base}/movimientos?ticker=${encodeURIComponent(c.symbol)}`} className="small" style={{ alignSelf: "flex-start" }}>Ver los movimientos de {c.symbol} →</Link>
    </div>
  );
}

function KV({ k, v, cls = "", total }: { k: string; v: string; cls?: string; total?: boolean }) {
  return <div className={`kv${total ? " total" : ""}`}><span>{k}</span><span className={cls}>{v}</span></div>;
}
