"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { saveNote } from "@/app/actions";
import { ASSET_TYPE_LABEL, type AssetType } from "@/lib/model";
import type { ValuedPosition } from "@/lib/portfolio";
import { money, moneySigned, pct, price, qty, tone } from "@/lib/format";
import { colorFor } from "./colors";
import PositionChart, { prefetchCharts, type ChartInput } from "./PositionChart";
import { isLocalListing } from "@/lib/fx";

type Sort = "value" | "pct_asc" | "pct_desc" | "weight" | "az";

export default function PositionsList({ portfolioId, currency, positions, notes, tradeCounts, initialType = "", initialSort = "value", initialOpen = null }: {
  portfolioId: string; currency: string; positions: ValuedPosition[]; notes: Record<string, string>; tradeCounts: Record<string, number>;
  initialType?: string; initialSort?: string; initialOpen?: string | null;
}) {
  const [q, setQ] = useState("");
  const [type, setType] = useState<AssetType | "">(positions.some((p) => p.assetType === initialType) ? (initialType as AssetType) : "");
  const [sort, setSort] = useState<Sort>((["value", "pct_asc", "pct_desc", "weight", "az"] as const).includes(initialSort as Sort) ? (initialSort as Sort) : "value");
  const [open, setOpen] = useState<string | null>(initialOpen);
  useEffect(() => {
    if (initialOpen) document.getElementById(`pos-${initialOpen}`)?.scrollIntoView({ block: "center" });
  }, [initialOpen]);
  // Precarga en segundo plano los gráficos (primero los de mayor valor), así abren al instante.
  useEffect(() => {
    const id = setTimeout(() => prefetchCharts(positions.map((p) => chartInput(portfolioId, p, currency))), 600);
    return () => clearTimeout(id);
  }, [positions, portfolioId, currency]);
  const types = useMemo(() => [...new Set(positions.map((p) => p.assetType))], [positions]);
  const maxW = Math.max(...positions.map((p) => p.weight ?? 0), 0.0001);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = positions.filter((p) => (!type || p.assetType === type) && (!t || p.symbol.toLowerCase().includes(t) || (p.name ?? "").toLowerCase().includes(t)));
    const nz = (v: number | null) => v ?? -Infinity;
    const by: Record<Sort, (a: ValuedPosition, b: ValuedPosition) => number> = {
      value: (a, b) => nz(b.value) - nz(a.value),
      weight: (a, b) => nz(b.weight) - nz(a.weight),
      pct_asc: (a, b) => (a.pnlPct ?? Infinity) - (b.pnlPct ?? Infinity),
      pct_desc: (a, b) => nz(b.pnlPct) - nz(a.pnlPct),
      az: (a, b) => a.symbol.localeCompare(b.symbol),
    };
    return [...list].sort(by[sort]);
  }, [positions, q, type, sort]);

  if (!positions.length) return <div className="card empty">No hay posiciones abiertas.</div>;

  return (
    <>
      <input className="input" type="search" placeholder="Buscar ticker o nombre" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="stack-sm">
        <span className="xs muted">Tipo de activo</span>
        <div className="chips" role="group" aria-label="Filtrar por tipo">
          <button type="button" className="chip" aria-pressed={type === ""} onClick={() => setType("")}>Todos</button>
          {types.map((t) => <button key={t} type="button" className="chip" aria-pressed={type === t} onClick={() => setType(type === t ? "" : t)}>{ASSET_TYPE_LABEL[t]}</button>)}
        </div>
      </div>
      <div className="row" style={{ alignItems: "center" }}>
        <label htmlFor="orden" className="small muted">Ordenar</label>
        <select id="orden" className="select" style={{ width: "auto", height: 40 }} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="value">Mayor valor</option>
          <option value="pct_asc">Peor resultado %</option>
          <option value="pct_desc">Mejor resultado %</option>
          <option value="weight">Mayor peso</option>
          <option value="az">A-Z</option>
        </select>
      </div>
      <div className="stack cards-grid" style={{ gap: 10 }}>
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
            {open === p.symbol && <Detail p={p} currency={currency} portfolioId={portfolioId} note={notes[p.symbol] ?? ""} trades={tradeCounts[p.symbol] ?? 0} />}
          </article>
        ))}
      </div>
    </>
  );
}

function Detail({ p, currency, portfolioId, note, trades }: { p: ValuedPosition; currency: string; portfolioId: string; note: string; trades: number }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note);
  const [pending, start] = useTransition();
  return (
    <div className="stack-sm" style={{ gap: 10 }}>
      <div style={{ paddingTop: 10, borderTop: "1px solid var(--line-soft)" }}>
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
