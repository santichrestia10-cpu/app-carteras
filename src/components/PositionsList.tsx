"use client";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { saveNote } from "@/app/actions";
import { ASSET_TYPE_LABEL, type AssetType } from "@/lib/model";
import type { ValuedPosition } from "@/lib/portfolio";
import { money, moneySigned, pct, price, qty, tone } from "@/lib/format";
import { colorFor } from "./colors";
import PositionChart, { prefetchCharts, type ChartInput } from "./PositionChart";
import { isLocalListing } from "@/lib/fx";
import Select from "@/components/Select";

type Sort = "value" | "pct_asc" | "pct_desc" | "weight" | "az";

/** Columnas de la tabla (vista de compu): cada una se puede ordenar tocando el encabezado. */
type Col = "symbol" | "quantity" | "price" | "value" | "day" | "pnl" | "weight";
const avgPrice = (p: ValuedPosition) => (p.costBasis != null && p.quantity ? p.costBasis / p.quantity : null);
const COLS: { k: Col; label: string; get: (p: ValuedPosition) => number | string | null }[] = [
  { k: "symbol", label: "Activo", get: (p) => p.symbol },
  { k: "quantity", label: "Cantidad", get: (p) => p.quantity },
  { k: "price", label: "Precio", get: (p) => p.price },
  { k: "value", label: "Valor", get: (p) => p.value },
  { k: "day", label: "Hoy", get: (p) => p.changePct },
  { k: "pnl", label: "Resultado", get: (p) => p.pnlPct },
  { k: "weight", label: "Peso", get: (p) => p.weight },
];
const FROM_SORT: Record<Sort, { k: Col; desc: boolean }> = {
  value: { k: "value", desc: true }, weight: { k: "weight", desc: true }, pct_asc: { k: "pnl", desc: false }, pct_desc: { k: "pnl", desc: true }, az: { k: "symbol", desc: false },
};
/** ¿Pantalla ancha? Ahí las posiciones se ven en una tabla en vez de tarjetas. */
const WIDE = "(min-width: 1024px)";
const watchWide = (cb: () => void) => {
  if (typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const isWide = () => typeof window.matchMedia === "function" && window.matchMedia(WIDE).matches;

export default function PositionsList({ portfolioId, currency, positions, notes, tradeCounts, initialType = "", initialSort = "value", initialOpen = null }: {
  portfolioId: string; currency: string; positions: ValuedPosition[]; notes: Record<string, string>; tradeCounts: Record<string, number>;
  initialType?: string; initialSort?: string; initialOpen?: string | null;
}) {
  const [q, setQ] = useState("");
  const [type, setType] = useState<AssetType | "">(positions.some((p) => p.assetType === initialType) ? (initialType as AssetType) : "");
  const [sort, setSort] = useState<Sort>((["value", "pct_asc", "pct_desc", "weight", "az"] as const).includes(initialSort as Sort) ? (initialSort as Sort) : "value");
  const [open, setOpen] = useState<string | null>(initialOpen);
  // Las dos vistas (tarjetas y tabla) están en la página y el CSS muestra la que corresponde, así no hay un salto al
  // cargar. `wide` solo decide en cuál de las dos se abre el detalle (gráfico y notas), para no dibujarlo dos veces.
  const wide = useSyncExternalStore(watchWide, isWide, () => false);
  const [tsort, setTsort] = useState(() => FROM_SORT[(["value", "pct_asc", "pct_desc", "weight", "az"] as const).includes(initialSort as Sort) ? (initialSort as Sort) : "value"]);
  useEffect(() => {
    if (initialOpen) document.getElementById(`${wide ? "fila" : "pos"}-${initialOpen}`)?.scrollIntoView({ block: "center" });
  }, [initialOpen, wide]);
  // Precarga en segundo plano los gráficos (primero los de mayor valor), así abren al instante.
  useEffect(() => {
    const id = setTimeout(() => prefetchCharts(positions.map((p) => chartInput(portfolioId, p, currency))), 600);
    return () => clearTimeout(id);
  }, [positions, portfolioId, currency]);
  const types = useMemo(() => [...new Set(positions.map((p) => p.assetType))], [positions]);
  const maxW = Math.max(...positions.map((p) => p.weight ?? 0), 0.0001);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return positions.filter((p) => (!type || p.assetType === type) && (!t || p.symbol.toLowerCase().includes(t) || (p.name ?? "").toLowerCase().includes(t)));
  }, [positions, q, type]);

  const rows = useMemo(() => {
    const list = filtered;
    const nz = (v: number | null) => v ?? -Infinity;
    const by: Record<Sort, (a: ValuedPosition, b: ValuedPosition) => number> = {
      value: (a, b) => nz(b.value) - nz(a.value),
      weight: (a, b) => nz(b.weight) - nz(a.weight),
      pct_asc: (a, b) => (a.pnlPct ?? Infinity) - (b.pnlPct ?? Infinity),
      pct_desc: (a, b) => nz(b.pnlPct) - nz(a.pnlPct),
      az: (a, b) => a.symbol.localeCompare(b.symbol),
    };
    return [...list].sort(by[sort]);
  }, [filtered, sort]);

  // Orden de la tabla: los que no tienen dato van siempre al final.
  const tableRows = useMemo(() => {
    const get = COLS.find((c) => c.k === tsort.k)!.get;
    return [...filtered].sort((a, b) => {
      const x = get(a), y = get(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      const d = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
      return tsort.desc ? -d : d;
    });
  }, [filtered, tsort]);
  const sum = (f: (p: ValuedPosition) => number | null) => filtered.reduce((s, p) => s + (f(p) ?? 0), 0);
  const totalValue = sum((p) => p.value), totalDay = sum((p) => p.dayChange), totalPnl = sum((p) => p.pnl), totalCost = sum((p) => (p.pnl != null ? p.costBasis : null));

  if (!positions.length) return <div className="card empty">No hay posiciones abiertas.</div>;

  return (
    <>
      <div className="pos-tools">
      <input className="input" type="search" placeholder="Buscar ticker o nombre" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="stack-sm">
        <span className="xs muted">Tipo de activo</span>
        <div className="chips" role="group" aria-label="Filtrar por tipo">
          <button type="button" className="chip" aria-pressed={type === ""} onClick={() => setType("")}>Todos</button>
          {types.map((t) => <button key={t} type="button" className="chip" aria-pressed={type === t} onClick={() => setType(type === t ? "" : t)}>{ASSET_TYPE_LABEL[t]}</button>)}
        </div>
      </div>
      </div>
      <div className="row pos-sort" style={{ alignItems: "center" }}>
        <label htmlFor="orden" className="small muted">Ordenar</label>
        <Select id="orden" style={{ width: "auto", height: 40 }} wrapStyle={{ flex: "none" }} value={sort} onChange={(v) => setSort(v as Sort)}
          options={[{ value: "value", label: "Mayor valor" }, { value: "pct_asc", label: "Peor resultado %" }, { value: "pct_desc", label: "Mejor resultado %" }, { value: "weight", label: "Mayor peso" }, { value: "az", label: "A-Z" }]} />
      </div>
      {/* Compu: tabla con todas las posiciones a la vista; se ordena tocando los encabezados */}
      <div className="card table-wrap pos-table" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              {COLS.map((c) => (
                <th key={c.k} aria-sort={tsort.k === c.k ? (tsort.desc ? "descending" : "ascending") : undefined}>
                  <button type="button" className="th-sort" onClick={() => setTsort({ k: c.k, desc: tsort.k === c.k ? !tsort.desc : c.k !== "symbol" })}>
                    {c.label}<span aria-hidden="true" className="th-arrow">{tsort.k === c.k ? (tsort.desc ? "↓" : "↑") : ""}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tableRows.map((p) => (
              <Fragment key={p.symbol}>
                <tr id={`fila-${p.symbol}`} className={`pos-row${open === p.symbol ? " open" : ""}`} onClick={() => setOpen(open === p.symbol ? null : p.symbol)}>
                  <td>
                    <button type="button" className="pos-name" aria-expanded={open === p.symbol} onClick={(e) => { e.stopPropagation(); setOpen(open === p.symbol ? null : p.symbol); }}>
                      <i className="dot" style={{ background: colorFor(p.assetType) }} title={ASSET_TYPE_LABEL[p.assetType]} />
                      <span className="stack-sm" style={{ gap: 1, minWidth: 0 }}>
                        <b>{p.symbol}</b>
                        <span className="xs muted ellipsis pos-sub">{p.name ?? ASSET_TYPE_LABEL[p.assetType]}</span>
                      </span>
                    </button>
                  </td>
                  <td>{qty(p.quantity)}</td>
                  <td>
                    <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end" }}>
                      <span>{price(p.price, currency)}</span>
                      {avgPrice(p) != null && <span className="xs muted" title="Precio promedio de compra">prom. {price(avgPrice(p), currency)}</span>}
                    </span>
                  </td>
                  <td className="strong">{money(p.value, currency)}</td>
                  <td>
                    {p.changePct != null
                      ? <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end" }}><span className={`strong ${tone(p.changePct)}`}>{pct(p.changePct)}</span><span className={`xs ${tone(p.dayChange)}`}>{p.dayChange != null ? moneySigned(p.dayChange, currency) : ""}</span></span>
                      : <span className="muted">—</span>}
                  </td>
                  <td>
                    {p.pnl != null
                      ? <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end" }}><span className={`strong ${tone(p.pnl)}`}>{moneySigned(p.pnl, currency)}</span><span className={`xs ${tone(p.pnl)}`}>{pct(p.pnlPct)}</span></span>
                      : <span className="muted">Sin costo</span>}
                  </td>
                  <td>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <span className="track pos-weight"><span style={{ display: "block", height: "100%", width: `${((p.weight ?? 0) / maxW) * 100}%`, background: colorFor(p.assetType) }} /></span>
                      <span style={{ minWidth: 44 }}>{pct(p.weight, false)}</span>
                    </span>
                  </td>
                </tr>
                {wide && open === p.symbol && (
                  <tr className="pos-detail-row">
                    <td colSpan={COLS.length}><Detail wide p={p} currency={currency} portfolioId={portfolioId} note={notes[p.symbol] ?? ""} trades={tradeCounts[p.symbol] ?? 0} /></td>
                  </tr>
                )}
              </Fragment>
            ))}
            {!tableRows.length && <tr><td colSpan={COLS.length} className="muted" style={{ textAlign: "center", padding: 28 }}>Ninguna posición coincide con la búsqueda.</td></tr>}
          </tbody>
          {tableRows.length > 1 && (
            <tfoot>
              <tr>
                <td className="strong">Total · {tableRows.length} posiciones</td>
                <td /><td />
                <td className="strong">{money(totalValue, currency)}</td>
                <td className={`strong ${tone(totalDay)}`}>{totalDay ? moneySigned(totalDay, currency) : "—"}</td>
                <td>
                  <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end" }}>
                    <span className={`strong ${tone(totalPnl)}`}>{moneySigned(totalPnl, currency)}</span>
                    {totalCost > 0 && <span className={`xs ${tone(totalPnl)}`}>{pct(totalPnl / totalCost)}</span>}
                  </span>
                </td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="stack cards-grid pos-cards" style={{ gap: 10 }}>
        {rows.map((p) => (
          <article key={p.symbol} id={`pos-${p.symbol}`} className={`card stack-sm${open === p.symbol ? " selected" : ""}`} style={{ padding: "14px 16px" }}>
            <button type="button" onClick={() => setOpen(open === p.symbol ? null : p.symbol)} aria-expanded={open === p.symbol}
              style={{ all: "unset", cursor: "pointer", display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Encabezado: ticker, tipo y valor */}
              <div className="row" style={{ alignItems: "flex-start" }}>
                <div className="stack-sm" style={{ gap: 3, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <span className="strong ellipsis" style={{ fontSize: 18, fontFamily: "var(--display)" }} title={p.symbol}>{p.symbol}</span>
                    <span className="tag" style={{ flex: "none" }}><i className="dot" style={{ background: colorFor(p.assetType) }} />{ASSET_TYPE_LABEL[p.assetType]}</span>
                  </div>
                  <span className="xs muted ellipsis">{p.name ?? ""}</span>
                </div>
                <div className="stack-sm" style={{ gap: 4, alignItems: "flex-end", flex: "none" }}>
                  <span className="strong num" style={{ fontSize: 18, fontFamily: "var(--display)" }}>{money(p.value, currency)}</span>
                  {p.changePct != null
                    ? <span className={`pill ${p.changePct > 0 ? "up" : p.changePct < 0 ? "down" : ""}`}>Hoy {pct(p.changePct)}</span>
                    : <span className="xs muted">{p.priceSource === "document" ? "Precio del documento" : ""}</span>}
                </div>
              </div>
              {/* Datos clave en tres columnas */}
              <div className="stats">
                <div><span>Cantidad</span><b className="num">{qty(p.quantity)}</b></div>
                <div><span>Precio</span><b className="num">{price(p.price, currency)}</b></div>
                <div><span>Resultado</span>
                  {p.pnl != null
                    ? <><b className={`num ${tone(p.pnl)}`}>{moneySigned(p.pnl, currency)}</b><em className={tone(p.pnl)}>{pct(p.pnlPct)}</em></>
                    : <b className="muted">Sin costo</b>}
                </div>
              </div>
              {/* Peso en la cartera */}
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="track" style={{ flex: 1 }}><div style={{ width: `${((p.weight ?? 0) / maxW) * 100}%`, background: colorFor(p.assetType) }} /></div>
                <span className="xs muted num" style={{ flex: "none" }}>{pct(p.weight, false)} de la cartera</span>
              </div>
            </button>
            {!wide && open === p.symbol && <Detail p={p} currency={currency} portfolioId={portfolioId} note={notes[p.symbol] ?? ""} trades={tradeCounts[p.symbol] ?? 0} />}
          </article>
        ))}
      </div>
    </>
  );
}

function Detail({ p, currency, portfolioId, note, trades, wide = false }: { p: ValuedPosition; currency: string; portfolioId: string; note: string; trades: number; wide?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note);
  const [pending, start] = useTransition();
  return (
    <div className={wide ? "pos-detail" : "stack-sm"} style={{ gap: wide ? undefined : 10 }}>
      <div className="pos-detail-chart" style={wide ? undefined : { paddingTop: 10, borderTop: "1px solid var(--line-soft)" }}>
        <PositionChart input={chartInput(portfolioId, p, currency)} currency={currency} />
      </div>
      <div className="grid3" style={{ paddingTop: 10, borderTop: "1px solid var(--line-soft)", fontSize: 12 }}>
        <div className="stack-sm" style={{ gap: 2 }}><span className="muted">Precio prom.</span><span className="strong num">{p.costBasis != null && p.quantity ? price(p.costBasis / p.quantity, currency) : "—"}</span></div>
        <div className="stack-sm" style={{ gap: 2 }}><span className="muted">Costo</span><span className="strong num">{money(p.costBasis, currency)}</span></div>
        <div className="stack-sm" style={{ gap: 2 }}><span className="muted">Hoy</span><span className={`strong num ${tone(p.dayChange)}`}>{p.dayChange != null ? moneySigned(p.dayChange, currency) : "—"}</span></div>
      </div>
      <div style={{ background: "var(--bg)", borderRadius: 10, padding: "10px 12px" }} className="stack-sm">
        <div className="row" style={{ alignItems: "center" }}>
          <span className="xs strong">Mis notas</span>
          {!editing && <button type="button" className="link-btn" onClick={() => setEditing(true)}>{note ? "Editar" : "Agregar"}</button>}
        </div>
        {editing ? (
          <>
            <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} aria-label={`Notas de ${p.symbol}`} placeholder="Por qué la compraste, a qué precio venderías, qué vigilar…" />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn dark" disabled={pending} onClick={() => start(async () => { await saveNote(portfolioId, p.symbol, text); setEditing(false); })}>{pending ? "Guardando…" : "Guardar"}</button>
              <button type="button" className="btn" onClick={() => { setText(note); setEditing(false); }}>Cancelar</button>
            </div>
          </>
        ) : (
          <span className="small" style={{ whiteSpace: "pre-wrap", lineHeight: 1.5, color: note ? "var(--ink-soft)" : "var(--muted)" }}>{note || "Sin notas."}</span>
        )}
      </div>
      <Link href={`/carteras/${portfolioId}/movimientos?ticker=${encodeURIComponent(p.symbol)}`} className="btn" style={{ height: 40, fontSize: 13 }}>Operaciones ({trades})</Link>
    </div>
  );
}

function chartInput(portfolioId: string, p: ValuedPosition, currency: string): ChartInput {
  return { portfolioId, symbol: p.symbol, quantity: p.quantity, price: p.price, cost: p.costBasis, local: isLocalListing(p.currency, currency) };
}
