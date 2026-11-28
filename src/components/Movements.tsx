"use client";
import { useMemo, useState, useTransition } from "react";
import { addTransaction, deleteTransaction } from "@/app/actions";
import { TX_TYPE_LABEL, TX_TYPES, type Transaction, type TxType } from "@/lib/model";
import { date, money, price, qty, tone } from "@/lib/format";
import { api, ApiError, goToLogin } from "@/lib/http";
import { prepareFile } from "@/lib/prepareFile";
import Select from "@/components/Select";
import { Upload } from "@/components/icons";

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
  // "Cargar orden": se lee la captura y el formulario se abre ya completo.
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<{ n: number; drafts: Draft[] } | null>(null);
  async function loadOrder(file: File) {
    setOrderBusy(true); setOrderError(null);
    try {
      const drafts = await readOrder(portfolioId, currency, file);
      setPrefill((p) => ({ n: (p?.n ?? 0) + 1, drafts }));
      setAdding(true);
    } catch (e) {
      if (e instanceof ApiError && e.session) { goToLogin(); return; }
      setOrderError((e as Error).message || "No se pudo leer la orden.");
    } finally {
      setOrderBusy(false);
    }
  }
  const tickers = useMemo(() => [...new Set(transactions.map((t) => t.symbol).filter(Boolean) as string[])].sort(), [transactions]);
  const rows = transactions.filter((t) => (!ticker || t.symbol === ticker) && (!group || GROUPS.find((g) => g.k === group)!.types.includes(t.type)));

  return (
    <>
      <div className="stack-sm">
        <div className="grid2">
          <label className="btn primary" style={{ height: 44, opacity: orderBusy ? 0.7 : 1 }}>
            <input type="file" aria-label="Cargar orden" accept="image/*,application/pdf" hidden disabled={orderBusy} onChange={(e) => { const f = e.target.files?.[0]; if (f) loadOrder(f); e.target.value = ""; }} />
            {orderBusy ? <><span className="spinner" aria-hidden="true" /> Leyendo la orden…</> : <><Upload size={18} /> Cargar orden</>}
          </label>
          <button type="button" className="btn" style={{ height: 44 }} onClick={() => { setPrefill(null); setAdding(!adding); }}>{adding ? "Cerrar" : "+ Agregar a mano"}</button>
        </div>
        <span className="xs muted">¿Compraste o vendiste algo? Tocá “Cargar orden” y subí la captura o el PDF: se completa sola para que la revises.</span>
      </div>
      {orderError && <div className="error" role="alert">{orderError}</div>}
      <Select style={{ height: 40 }} aria-label="Filtrar por ticker" value={ticker} onChange={setTicker}
        options={[{ value: "", label: "Todos los tickers" }, ...tickers.map((t) => ({ value: t, label: t }))]} />
      <div className="chips" role="group" aria-label="Tipo de movimiento">
        {GROUPS.map((g) => <button key={g.k} type="button" className="chip" aria-pressed={group === g.k} onClick={() => setGroup(g.k)}>{g.l}</button>)}
      </div>
      {adding && <AddForm key={prefill?.n ?? "manual"} portfolioId={portfolioId} currency={currency} initial={prefill?.drafts} onDone={() => { setAdding(false); setPrefill(null); }} />}
      {rows.length > 0 && (
        <div className="row small" style={{ padding: "0 2px" }}>
          <span className="muted">{rows.length} movimiento{rows.length === 1 ? "" : "s"}</span>
          <span className={`strong num ${tone(rows.reduce((s, t) => s + (t.amount ?? 0), 0))}`}>Neto {money(rows.reduce((s, t) => s + (t.amount ?? 0), 0), currency, 2)}</span>
        </div>
      )}
      {!rows.length && <div className="card empty">No hay movimientos{ticker || group ? " con estos filtros" : ". Cargá documentos o agregá los aportes a mano"}.</div>}
      {rows.length <= GROUP_FROM ? (
        <div className="stack cards-grid" style={{ gap: 10 }}>
          {rows.map((t) => <Row key={t.id} t={t} currency={currency} portfolioId={portfolioId} />)}
        </div>
      ) : (
        // Muchas filas (ej. una billetera con pagos diarios): un renglón por mes, que se abre para ver el detalle.
        <div className="stack" style={{ gap: 10 }}>
          {byMonth(rows).map(([month, list], i) => {
            const flows = list.filter((t) => t.type === "deposit" || t.type === "withdrawal");
            const net = (flows.length ? flows : list).reduce((s, t) => s + (t.amount ?? 0), 0);
            return (
              <details key={month} className="card" style={{ padding: "12px 16px" }} open={i === 0 && list.length <= GROUP_FROM}>
                <summary style={{ cursor: "pointer", listStyle: "none" }}>
                  <div className="row">
                    <span className="strong" style={{ textTransform: "capitalize" }}>{monthLabel(month)}</span>
                    <span className={`strong num ${tone(net)}`}>{money(net, currency, 2)}</span>
                  </div>
                  <div className="row xs muted">
                    <span>{list.length} movimiento{list.length === 1 ? "" : "s"} · tocá para ver el detalle</span>
                    <span>{flows.length ? "aportes menos retiros" : "neto"}</span>
                  </div>
                </summary>
                <div className="stack cards-grid" style={{ gap: 10, marginTop: 12 }}>
                  {list.map((t) => <Row key={t.id} t={t} currency={currency} portfolioId={portfolioId} />)}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </>
  );
}

/** A partir de cuántas filas la lista se agrupa por mes. */
const GROUP_FROM = 60;
const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
function byMonth(rows: Tx[]): [string, Tx[]][] {
  const map = new Map<string, Tx[]>();
  for (const t of rows) map.set(t.date.slice(0, 7), [...(map.get(t.date.slice(0, 7)) ?? []), t]);
  return [...map].sort((a, b) => b[0].localeCompare(a[0]));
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

type Draft = { date: string; type: TxType; symbol: string; quantity: string; price: string; fees: string; amount: string; currency: string; description: string };
const TRADE: TxType[] = ["buy", "sell", "split", "transfer_in", "transfer_out"];
const AMOUNT_LABEL: Partial<Record<TxType, string>> = {
  deposit: "Monto que ingresó", withdrawal: "Monto que retiraste", dividend: "Dividendo cobrado", interest: "Interés cobrado",
  tax: "Impuesto o retención", fee: "Comisión cobrada", capital_return: "Capital devuelto",
};
const num = (v: string) => { if (!v.trim()) return null; const n = Number(v.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
const today = () => new Date().toISOString().slice(0, 10);
const blank = (currency: string): Draft => ({ date: today(), type: "buy", symbol: "", quantity: "", price: "", fees: "", amount: "", currency, description: "" });

function toForm(d: Draft): FormData {
  const f = new FormData();
  Object.entries(d).forEach(([k, v]) => { if (v !== "") f.set(k, k === "quantity" || k === "price" || k === "fees" || k === "amount" ? String(num(v) ?? "") : v); });
  return f;
}

function fromTx(t: Transaction, currency: string): Draft {
  const s = (v: number | null | undefined) => (v == null ? "" : String(Math.round(Math.abs(v) * 1e6) / 1e6).replace(".", ","));
  return { date: t.date, type: t.type, symbol: t.symbol ?? "", quantity: s(t.quantity), price: s(t.price), fees: s(t.fees), amount: s(t.amount), currency: t.currency ?? currency, description: t.description ?? "" };
}

/** Lee la captura o el PDF de una orden y devuelve los movimientos listos para revisar. */
async function readOrder(portfolioId: string, currency: string, original: File): Promise<Draft[]> {
  // Las fotos del celular se achican antes de enviarlas: suben más rápido y no chocan con el límite de tamaño.
  const { file } = await prepareFile(original);
  const body = new FormData();
  body.set("file", file, file.name);
  const json = await api<{ transactions: Transaction[] }>(`/api/carteras/${portfolioId}/leer-orden`, { method: "POST", body, retries: 0 });
  return json.transactions.map((t) => fromTx(t, currency));
}
const ONE = "Completado desde la captura: revisá los datos y guardá.";
const several = (n: number) => `La captura tiene ${n} operaciones.`;

function AddForm({ portfolioId, currency, initial, onDone }: { portfolioId: string; currency: string; initial?: Draft[]; onDone: () => void }) {
  const [d, setD] = useState<Draft>(() => (initial?.length === 1 ? initial[0] : blank(currency)));
  const [many, setMany] = useState<Draft[]>(() => (initial && initial.length > 1 ? initial : []));
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState<string | null>(() => (!initial?.length ? null : initial.length === 1 ? ONE : several(initial.length)));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Si se cambia cantidad, precio o comisión, el total vuelve a calcularse (se descarta el de la captura).
  const set = (k: keyof Draft) => (e: { target: { value: string } }) =>
    setD({ ...d, [k]: e.target.value, ...(TRADE.includes(d.type) && ["quantity", "price", "fees"].includes(k) ? { amount: "" } : {}) });
  const trade = TRADE.includes(d.type);
  const q = num(d.quantity), p = num(d.price), fee = num(d.fees) ?? 0;
  const total = d.amount ? num(d.amount) : q != null && p != null ? q * p + (d.type === "sell" ? -fee : fee) : null;
  const cur = d.currency === "ARS" ? "ARS" : currency;

  async function readCapture(original: File) {
    setReading(true); setError(null); setNote(null);
    try {
      const drafts = await readOrder(portfolioId, currency, original);
      if (drafts.length === 1) { setD(drafts[0]); setMany([]); setNote(ONE); }
      else { setMany(drafts); setNote(several(drafts.length)); }
    } catch (e) {
      if (e instanceof ApiError && e.session) { goToLogin(); return; }
      setError((e as Error).message || "No se pudo leer la imagen.");
    } finally {
      setReading(false);
    }
  }

  function save(list: Draft[]) {
    setError(null);
    start(async () => {
      for (const item of list) {
        const r = await addTransaction(portfolioId, undefined, toForm(item));
        if (r?.error) { setError(`${item.symbol || TX_TYPE_LABEL[item.type]}: ${r.error}`); return; }
      }
      onDone();
    });
  }

  return (
    <div className="card stack">
      <h2 className="h2">Agregar movimiento</h2>
      <label className="btn" style={{ width: "100%", borderStyle: "dashed", opacity: reading ? 0.6 : 1 }}>
        <input type="file" accept="image/*,application/pdf" hidden disabled={reading} onChange={(e) => { const f = e.target.files?.[0]; if (f) readCapture(f); e.target.value = ""; }} />
        {reading ? "Leyendo la captura…" : "📷 Completar con otra captura de la orden"}
      </label>
      {note && <div className="xs" style={{ color: "var(--accent)" }}>{note}</div>}

      {many.length > 1 ? (
        <div className="stack-sm">
          {many.map((m, i) => (
            <div key={i} className="row small" style={{ borderBottom: "1px solid var(--line)", padding: "6px 0" }}>
              <span><b>{m.symbol || TX_TYPE_LABEL[m.type]}</b> · {TX_TYPE_LABEL[m.type]}{m.quantity ? ` · ${m.quantity} × ${m.price}` : ""}</span>
              <span className="muted">{m.currency} {m.amount || ""}</span>
            </div>
          ))}
          {error && <div className="error">{error}</div>}
          <button type="button" className="btn primary" disabled={pending} onClick={() => save(many)}>{pending ? "Guardando…" : `Guardar las ${many.length}`}</button>
          <button type="button" className="link-btn" onClick={() => { setMany([]); setNote(null); }}>Cargar a mano</button>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save([d]); }}>
          <div className="grid2">
            <div className="field"><label htmlFor="t-type">Qué pasó</label>
              <Select id="t-type" value={d.type} onChange={(v) => setD({ ...d, type: v as TxType })}
                options={TX_TYPES.filter((x) => x !== "other").map((x) => ({ value: x, label: TX_TYPE_LABEL[x] }))} />
            </div>
            <div className="field"><label htmlFor="t-date">Fecha</label><input id="t-date" type="date" className="input" required value={d.date} onChange={set("date")} /></div>
          </div>
          {(trade || ["dividend", "tax", "interest", "capital_return"].includes(d.type)) && (
            <div className="field"><label htmlFor="t-sym">Ticker {trade ? "" : "(opcional)"}</label>
              <input id="t-sym" className="input" autoCapitalize="characters" placeholder="Ej. AAPL, GGAL, AL30" value={d.symbol} onChange={set("symbol")} />
            </div>
          )}
          {trade && (
            <>
              <div className="grid2">
                <div className="field"><label htmlFor="t-q">{d.type === "split" ? "Acciones que se suman" : "Cantidad"}</label>
                  <input id="t-q" inputMode="decimal" className="input" placeholder={d.type === "split" ? "Ej. 434" : "Ej. 10"} value={d.quantity} onChange={set("quantity")} />
                  <span className="xs muted">Acciones, cuotapartes o nominales</span>
                </div>
                {d.type !== "split" && (
                  <div className="field"><label htmlFor="t-p">Precio por unidad</label>
                    <input id="t-p" inputMode="decimal" className="input" placeholder="Ej. 185,50" value={d.price} onChange={set("price")} />
                    <span className="xs muted">Lo que pagaste por cada una</span>
                  </div>
                )}
              </div>
              {d.type !== "split" && (
                <div className="grid2">
                  <div className="field"><label htmlFor="t-f">Comisión (opcional)</label>
                    <input id="t-f" inputMode="decimal" className="input" placeholder="Ej. 1,50" value={d.fees} onChange={set("fees")} />
                    <span className="xs muted">Total de gastos de la orden</span>
                  </div>
                  <CurrencyField d={d} base={currency} onChange={set("currency")} />
                </div>
              )}
            </>
          )}
          {!trade && (
            <div className="grid2">
              <div className="field"><label htmlFor="t-a">{AMOUNT_LABEL[d.type] ?? "Monto"}</label>
                <input id="t-a" inputMode="decimal" className="input" required placeholder="Ej. 1.000" value={d.amount} onChange={set("amount")} />
              </div>
              <CurrencyField d={d} base={currency} onChange={set("currency")} />
            </div>
          )}
          <div className="field"><label htmlFor="t-d">Nota (opcional)</label><input id="t-d" className="input" placeholder="Ej. compra recomendada por el asesor" value={d.description} onChange={set("description")} /></div>
          {trade && d.type !== "split" && total != null && (
            <div className="row small" style={{ background: "var(--bg)", borderRadius: 10, padding: "10px 12px" }}>
              <span className="muted">{d.type === "buy" || d.type === "transfer_in" ? "Sale de la cuenta" : "Entra a la cuenta"}</span>
              <span className="strong num">{money(total, cur, 2)}</span>
            </div>
          )}
          {d.type === "split" && <p className="xs muted" style={{ margin: 0 }}>Ej.: tenías 62 y con un split 8:1 pasás a 496 → poné 434.</p>}
          {d.currency === "ARS" && currency !== "ARS" && <p className="xs muted" style={{ margin: 0 }}>Se guarda en {currency} al dólar MEP de esa fecha (queda anotado el monto en pesos).</p>}
          {error && <div className="error">{error}</div>}
          <button className="btn primary" disabled={pending}>{pending ? "Guardando…" : "Guardar"}</button>
        </form>
      )}
    </div>
  );
}

function CurrencyField({ d, base, onChange }: { d: Draft; base: string; onChange: (e: { target: { value: string } }) => void }) {
  return (
    <div className="field"><label htmlFor="t-cur">Moneda</label>
      <Select id="t-cur" value={d.currency} onChange={(v) => onChange({ target: { value: v } })}
        options={[{ value: base, label: base === "USD" ? "Dólares (USD)" : base }, ...(base !== "ARS" ? [{ value: "ARS", label: "Pesos (ARS)" }] : [])]} />
    </div>
  );
}
