/**
 * Limpieza de movimientos que es igual para cualquier broker:
 *  - el mismo instrumento escrito de dos formas ("BTC.USD-PAXOS" y "BTC");
 *  - la misma operación informada dos veces con distinto detalle (el total de la
 *    orden en un reporte y sus ejecuciones parciales en otro);
 *  - traspasos internos entre subcuentas (sale de una y entra a otra el mismo día).
 */
import type { Transaction } from "../model";

/** Ticker base de un par contra el dólar: "BTC.USD-PAXOS", "ETH-USD", "BTC/USD" → "BTC", "ETH". */
export function canonSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  const m = s.match(/^([A-Z0-9]{2,10})[.\/\- ]USDT?(?:[.\- ][A-Z0-9]+)?$/);
  return m ? m[1] : s;
}

const TRADES = new Set(["buy", "sell"]);
const groupKey = (t: Transaction) => `${t.date}|${t.type}|${canonSymbol(t.symbol ?? "")}`;
const total = (rows: Transaction[]) => rows.reduce((s, t) => s + (t.amount ?? 0), 0);
/**
 * Mismo total, salvo redondeos o una comisión informada de otra forma (5 centavos o 0,5%).
 * Si los dos lados traen todas las cantidades, también tienen que coincidir (2%).
 */
function same(a: Transaction[], b: Transaction[]): boolean {
  const ta = total(a), tb = total(b);
  if (Math.abs(ta - tb) > Math.max(0.05, 0.005 * Math.max(Math.abs(ta), Math.abs(tb)))) return false;
  if (a.every((t) => t.quantity) && b.every((t) => t.quantity)) {
    const qa = a.reduce((s, t) => s + t.quantity!, 0), qb = b.reduce((s, t) => s + t.quantity!, 0);
    if (Math.abs(qa - qb) > 0.02 * Math.max(qa, qb)) return false;
  }
  return true;
}
const isTrade = (t: Transaction) => TRADES.has(t.type) && Boolean(t.symbol) && t.amount != null;

function groups(list: Transaction[]): Map<string, Transaction[]> {
  const m = new Map<string, Transaction[]>();
  for (const t of list) if (isTrade(t)) m.set(groupKey(t), [...(m.get(groupKey(t)) ?? []), t]);
  return m;
}

/**
 * Entre varios documentos de una misma carga: si dos traen las compras o ventas de
 * un instrumento en un mismo día por el mismo total, es la misma operación contada
 * dos veces (ej. la orden en el extracto y sus ejecuciones parciales en el historial).
 * Se deja una sola versión: la que tiene menos filas (la orden completa).
 */
export function dedupeAcrossDocuments(lists: Transaction[][]): { lists: Transaction[][]; removed: number } {
  const maps = lists.map(groups);
  const drop = lists.map(() => new Set<Transaction>());
  const keys = new Set(maps.flatMap((m) => [...m.keys()]));
  for (const key of keys) {
    const present = maps.map((m, i) => ({ i, rows: m.get(key) })).filter((x): x is { i: number; rows: Transaction[] } => Boolean(x.rows));
    if (present.length < 2) continue;
    const withQty = (rows: Transaction[]) => rows.filter((t) => t.quantity).length / rows.length;
    const keeper = [...present].sort((a, b) => a.rows.length - b.rows.length || withQty(b.rows) - withQty(a.rows) || a.i - b.i)[0];
    for (const other of present) {
      if (other === keeper || !same(other.rows, keeper.rows)) continue;
      other.rows.forEach((t) => drop[other.i].add(t));
    }
  }
  return { lists: lists.map((l, i) => l.filter((t) => !drop[i].has(t))), removed: drop.reduce((s, d) => s + d.size, 0) };
}

/**
 * Contra lo ya guardado: una compra o venta nueva que coincide en día, instrumento
 * y total con lo que ya hay es la misma operación, aunque venga con otro detalle.
 */
export function alreadyStored(fresh: Transaction[], existing: Transaction[]): Set<Transaction> {
  const known = groups(existing);
  const out = new Set<Transaction>();
  for (const [key, rows] of groups(fresh)) {
    const prev = known.get(key);
    if (prev && same(rows, prev)) rows.forEach((t) => out.add(t));
  }
  // El mismo cobro o cargo con otro detalle (otro reporte del mismo broker lo escribe distinto):
  // igual día, moneda e importe exacto, y un tipo equivalente. Cada fila guardada se usa una sola vez.
  const used = new Set<Transaction>();
  const byDay = new Map<string, Transaction[]>();
  for (const e of existing) if (e.amount) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  for (const t of fresh) {
    if (out.has(t) || !t.amount) continue;
    const match = (byDay.get(t.date) ?? []).find((e) => !used.has(e) && (e.currency ?? "USD") === (t.currency ?? "USD") && Math.abs(e.amount! - t.amount!) < 0.005 && equivalent(e.type, t.type));
    if (match) { used.add(match); out.add(t); }
  }
  return out;
}

const EQUIV: string[][] = [["sell", "capital_return"], ["tax", "fee"], ["dividend", "interest", "capital_return"], ["deposit", "transfer_in"], ["withdrawal", "transfer_out"]];
const equivalent = (a: Transaction["type"], b: Transaction["type"]) => a === b || EQUIV.some((g) => g.includes(a) && g.includes(b));

/**
 * Traspasos internos: una salida y una entrada de efectivo por el mismo importe el
 * mismo día (ej. de la cuenta principal a la subcuenta de cripto) no son un retiro
 * ni un aporte. Se marcan como movimiento interno: no cuentan como aportes.
 */
export function markInternalTransfers(txs: Transaction[]): { transactions: Transaction[]; pairs: number } {
  const flows = txs.filter((t) => (t.type === "deposit" || t.type === "withdrawal") && !t.symbol && t.amount);
  const used = new Set<Transaction>();
  let pairs = 0;
  for (const a of flows) {
    if (used.has(a) || (a.amount ?? 0) <= 0) continue;
    const b = flows.find((x) => !used.has(x) && x !== a && x.date === a.date && Math.abs((x.amount ?? 0) + (a.amount ?? 0)) < 0.005 && normCur(x) === normCur(a));
    if (!b) continue;
    used.add(a); used.add(b); pairs++;
  }
  return {
    pairs,
    transactions: txs.map((t) => (used.has(t) ? { ...t, type: "other" as const, description: `Movimiento interno · ${t.description ?? "traspaso entre cuentas"}` } : t)),
  };
}

const normCur = (t: Transaction) => (t.currency ?? "").toUpperCase();

const FLOW = new Set(["deposit", "withdrawal", "transfer_in", "transfer_out", "other"]);
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Una captura de pantalla a veces se lee en dólares cuando el monto es en pesos (el signo "$"
 * es el mismo). Si ese movimiento coincide en fecha (±3 días) y en número con uno en pesos de
 * otro documento de la carga, es el mismo leído con la moneda equivocada: se saca el de dólares.
 * Se llama antes de convertir monedas (los montos todavía son los originales). Modifica `docs`.
 */
export function dropCurrencyMisreads(docs: { fileName: string; data: { currency: string; transactions: Transaction[] } }[]): string[] {
  const cur = (d: (typeof docs)[number], t: Transaction) => (t.currency ?? d.data.currency ?? "").toUpperCase();
  const pesos = docs.flatMap((d, i) => d.data.transactions.filter((t) => FLOW.has(t.type) && cur(d, t) === "ARS").map((t) => ({ t, i })));
  if (!pesos.length) return [];
  const notes: string[] = [];
  docs.forEach((d, i) => {
    const keep = d.data.transactions.filter((t) => {
      if (!FLOW.has(t.type) || cur(d, t) !== "USD" || !t.amount) return true;
      const twin = pesos.find((p) => p.i !== i && days(p.t.date, t.date) <= 3 && Math.sign(p.t.amount ?? 0) === Math.sign(t.amount!)
        && Math.abs(Math.abs(p.t.amount ?? 0) - Math.abs(t.amount!)) <= 0.005 * Math.abs(t.amount!));
      if (!twin) return true;
      const n = Math.abs(t.amount!).toLocaleString("es-AR", { maximumFractionDigits: 2 });
      notes.push(`${d.fileName}: el movimiento del ${t.date.split("-").reverse().join("/")} se leyó como US$ ${n}, pero es el mismo de $ ${n} (pesos) de ${docs[twin.i].fileName}. Se cuenta una sola vez, en pesos.`);
      return false;
    });
    d.data.transactions = keep;
  });
  return notes;
}
