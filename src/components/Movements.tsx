"use client";
import { useActionState, useMemo, useState, useTransition } from "react";
import { addTransaction, deleteTransaction, type FormState } from "@/app/actions";
import { TX_TYPE_LABEL, TX_TYPES, type Transaction, type TxType } from "@/lib/model";
import { date, money, price, qty, tone } from "@/lib/format";

type Tx = Transaction & { id: string };
const GROUPS: { k: string; l: string; types: TxType[] }[] = [
  { k: "", l: "Todos", types: [] },
  { k: "trades", l: "Compras y ventas", types: ["buy", "sell", "split", "transfer_in", "transfer_out"] },
  { k: "income", l: "Dividendos e intereses", types: ["dividend", "interest", "capital_return"] },
  { k: "cash", l: "Aportes y retiros", types: ["deposit", "withdrawal"] },
  { k: "costs", l: "Impuestos y comisiones", types: ["tax", "fee"] },
];

export default function Movements({ portfolioId, currency, transactions, initialTicker, initialGroup = "" }: { portfolioId: string; currency: string; transactions: Tx[]; initialTicker: string; initialGroup?: string }) {
  const [ticker, setTicker] = useState(initialTicker);
  const [group, setGroup] = useState(GROUPS.some((g) => g.k === initialGroup) ? initialGroup : "");
  const [adding, setAdding] = useState(false);
  const tickers = useMemo(() => [...new Set(transactions.map((t) => t.symbol).filter(Boolean) as string[])].sort(), [transactions]);
  const rows = transactions.filter((t) => (!ticker || t.symbol === ticker) && (!group || GROUPS.find((g) => g.k === group)!.types.includes(t.type)));

  return (
    <>
      <div className="row" style={{ alignItems: "center" }}>
        <select className="select" style={{ width: "auto", height: 40 }} aria-label="Filtrar por ticker" value={ticker} onChange={(e) => setTicker(e.target.value)}>
          <option value="">Todos los tickers</option>
          {tickers.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <button type="button" className="btn primary" style={{ height: 40 }} onClick={() => setAdding(!adding)}>{adding ? "Cerrar" : "Agregar"}</button>
      </div>
      <div className="chips" role="group" aria-label="Tipo de movimiento">
        {GROUPS.map((g) => <button key={g.k} type="button" className="chip" aria-pressed={group === g.k} onClick={() => setGroup(g.k)}>{g.l}</button>)}
      </div>
      {adding && <AddForm portfolioId={portfolioId} onDone={() => setAdding(false)} />}
      {rows.length > 0 && (
        <div className="row small" style={{ padding: "0 2px" }}>
          <span className="muted">{rows.length} movimiento{rows.length === 1 ? "" : "s"}</span>
          <span className={`strong num ${tone(rows.reduce((s, t) => s + (t.amount ?? 0), 0))}`}>Neto {money(rows.reduce((s, t) => s + (t.amount ?? 0), 0), currency, 2)}</span>
        </div>
      )}
      {!rows.length && <div className="card empty">No hay movimientos{ticker || group ? " con estos filtros" : ". Cargá documentos o agregá los aportes a mano"}.</div>}
      <div className="stack" style={{ gap: 10 }}>
        {rows.map((t) => <Row key={t.id} t={t} currency={currency} portfolioId={portfolioId} />)}
      </div>
    </>
  );
}

function Row({ t, currency, portfolioId }: { t: Tx; currency: string; portfolioId: string }) {
  const [pending, start] = useTransition();
  return (
    <article className="card stack-sm" style={{ padding: "12px 16px", opacity: pending ? 0.5 : 1 }}>
      <div className="row">
        <div style={{ display: "flex", gap: 8, alignItems: "baseline", minWidth: 0 }}>
          {t.symbol && <span className="strong">{t.symbol}</span>}
          <span className="xs" style={{ border: "1px solid var(--line)", borderRadius: 999, padding: "1px 8px", color: "var(--muted)" }}>{t.type === "other" && /activity within|journal|interno/i.test(t.description ?? "") ? "Movimiento interno" : TX_TYPE_LABEL[t.type]}</span>
        </div>
        <span className={`strong num ${tone(t.amount)}`}>{t.type === "split" ? "sin desembolso" : money(t.amount, currency, 2)}</span>
      </div>
      <div className="row xs muted">
        <span className="ellipsis">{t.quantity ? `${t.type === "split" ? "+" : ""}${qty(t.quantity)}${t.price ? ` × ${price(t.price, currency)}` : ""}${t.fees ? ` · com. ${price(t.fees, currency)}` : ""}` : t.description ?? ""}</span>
        <span style={{ flex: "none" }}>{date(t.date)}</span>
      </div>
      {t.quantity != null && t.description && <span className="xs muted ellipsis">{t.description}</span>}
      <button type="button" className="link-btn" style={{ alignSelf: "flex-start", padding: 0, color: "var(--muted)" }}
        onClick={() => { if (window.confirm("¿Borrar este movimiento? No se puede deshacer.")) start(() => deleteTransaction(portfolioId, t.id)); }}>Borrar</button>
    </article>
  );
}

function AddForm({ portfolioId, onDone }: { portfolioId: string; onDone: () => void }) {
  const [type, setType] = useState<TxType>("deposit");
  const [state, action, pending] = useActionState(async (s: FormState, f: FormData) => {
    const r = await addTransaction(portfolioId, s, f);
    if (r?.ok) onDone();
    return r;
  }, undefined);
  const trade = ["buy", "sell", "split", "transfer_in", "transfer_out"].includes(type);
  return (
    <form action={action} className="card stack">
      <h2 className="h2">Agregar movimiento</h2>
      <div className="grid2">
        <div className="field"><label htmlFor="t-date">Fecha</label><input id="t-date" name="date" type="date" className="input" required defaultValue={new Date().toISOString().slice(0, 10)} /></div>
        <div className="field"><label htmlFor="t-type">Tipo</label>
          <select id="t-type" name="type" className="select" value={type} onChange={(e) => setType(e.target.value as TxType)}>
            {TX_TYPES.filter((x) => x !== "other").map((x) => <option key={x} value={x}>{TX_TYPE_LABEL[x]}</option>)}
          </select>
        </div>
      </div>
      {(trade || ["dividend", "tax"].includes(type)) && <div className="field"><label htmlFor="t-sym">Ticker</label><input id="t-sym" name="symbol" className="input" autoCapitalize="characters" /></div>}
      {trade && (
        <div className="grid3">
          <div className="field"><label htmlFor="t-q">Cantidad</label><input id="t-q" name="quantity" inputMode="decimal" className="input" /></div>
          {type !== "split" && <div className="field"><label htmlFor="t-p">Precio</label><input id="t-p" name="price" inputMode="decimal" className="input" /></div>}
          {type !== "split" && <div className="field"><label htmlFor="t-f">Comisión</label><input id="t-f" name="fees" inputMode="decimal" className="input" /></div>}
        </div>
      )}
      {!trade && <div className="field"><label htmlFor="t-a">Monto</label><input id="t-a" name="amount" inputMode="decimal" className="input" required /></div>}
      <div className="field"><label htmlFor="t-d">Nota (opcional)</label><input id="t-d" name="description" className="input" /></div>
      {type === "split" && <p className="xs muted" style={{ margin: 0 }}>En un split, la cantidad es la de acciones que se suman (ej. 62 → 496 en un 8:1: poné 434).</p>}
      {state?.error && <div className="error">{state.error}</div>}
      <button className="btn primary" disabled={pending}>{pending ? "Guardando…" : "Guardar"}</button>
    </form>
  );
}
