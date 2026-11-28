/**
 * Compara una carga nueva con lo que ya sabe la app de la cartera y arma la
 * lista de cosas que el usuario tiene que confirmar antes de guardar.
 */
import type { CanonicalImport, Holding, Transaction } from "./model";
import { txKey } from "./keys";
import { alreadyStored } from "./import/dedupe";

export interface PreviousState {
  asOf: string;
  holdings: Holding[];
  cash: number;
}

export type Issue =
  | { kind: "split"; symbol: string; from: number; to: number; factor: number }
  | { kind: "reverse_split"; symbol: string; from: number; to: number; factor: number }
  | { kind: "quantity_mismatch"; symbol: string; expected: number; found: number }
  | { kind: "new_position"; symbol: string; quantity: number }
  | { kind: "closed_position"; symbol: string; quantity: number }
  | { kind: "cash_gap"; expected: number; found: number; diff: number }
  /** Se vendió o rescató más de lo que había: falta alguna compra o ingreso anterior. */
  | { kind: "oversold"; symbol: string; from: string; to: string; count: number; quantity: number; amount: number }
  /** Los movimientos no cierran con el saldo que informa el documento a esa fecha. */
  | { kind: "balance_gap"; symbol: string; since: string | null; date: string; expected: number; found: number; amount: number }
  | { kind: "missing_date" }
  | { kind: "older_than_last"; last: string; asOf: string };

export interface Reconciliation {
  newTransactions: Transaction[];
  duplicates: number;
  issues: Issue[];
}

const EPS = 1e-6;

function isCash(h: Holding) {
  return h.assetType === "cash";
}

function nearInt(x: number): number | null {
  const r = Math.round(x);
  return r >= 2 && Math.abs(x - r) < 1e-3 ? r : null;
}

/**
 * Clave de guardado de un movimiento. Dos movimientos idénticos el mismo día
 * (dos pagos del mismo importe) son válidos: el segundo lleva "#2", el tercero "#3".
 */
export const storedKey = (base: string, n: number) => (n > 1 ? `${base}#${n}` : base);

/** Cuántas veces está guardado ya un movimiento con esa clave. */
export function storedCount(keys: Set<string>, base: string): number {
  let n = 0;
  while (keys.has(storedKey(base, n + 1))) n++;
  return n;
}

export function reconcile(prev: PreviousState | null, existingKeys: Set<string>, batch: CanonicalImport, existing: Transaction[] = []): Reconciliation {
  const issues: Issue[] = [];
  const fresh: Transaction[] = [];
  let duplicates = 0;
  // Ya guardado: el mismo movimiento exacto (tantas veces como ya figure), o la misma
  // compra/venta con otro detalle (mismo día, instrumento y total: ej. la orden completa
  // vs sus ejecuciones parciales).
  const seen = new Map<string, number>();
  const exact = new Set<Transaction>();
  for (const t of batch.transactions) {
    const k = txKey(t);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n <= storedCount(existingKeys, k)) exact.add(t);
  }
  const known = existing.length ? alreadyStored(batch.transactions.filter((t) => !exact.has(t)), existing) : new Set<Transaction>();
  for (const t of batch.transactions) {
    if (exact.has(t) || known.has(t)) duplicates++;
    else fresh.push(t);
  }
  if (!batch.asOf && batch.holdings.length) issues.push({ kind: "missing_date" });
  if (!prev || !batch.holdings.length || !batch.asOf) return { newTransactions: fresh, duplicates, issues };
  if (batch.asOf < prev.asOf) issues.push({ kind: "older_than_last", last: prev.asOf, asOf: batch.asOf });

  // Cantidad esperada = corte anterior + movimientos nuevos entre ambas fechas.
  const between = fresh.filter((t) => t.date > prev.asOf && t.date <= batch.asOf!);
  const expected = new Map<string, number>();
  prev.holdings.filter((h) => !isCash(h)).forEach((h) => expected.set(h.symbol, h.quantity));
  for (const t of between) {
    if (!t.symbol || !t.quantity) continue;
    const q = expected.get(t.symbol) ?? 0;
    if (t.type === "buy" || t.type === "transfer_in" || t.type === "split") expected.set(t.symbol, q + t.quantity);
    if (t.type === "sell" || t.type === "transfer_out") expected.set(t.symbol, q - t.quantity);
  }
  const found = new Map(batch.holdings.filter((h) => !isCash(h)).map((h) => [h.symbol, h.quantity]));

  for (const [symbol, qty] of found) {
    const exp = expected.get(symbol) ?? 0;
    if (Math.abs(exp - qty) < EPS * Math.max(1, qty)) continue;
    if (exp < EPS) { issues.push({ kind: "new_position", symbol, quantity: qty }); continue; }
    const up = nearInt(qty / exp);
    const down = nearInt(exp / qty);
    if (up) issues.push({ kind: "split", symbol, from: exp, to: qty, factor: up });
    else if (down) issues.push({ kind: "reverse_split", symbol, from: exp, to: qty, factor: down });
    else issues.push({ kind: "quantity_mismatch", symbol, expected: exp, found: qty });
  }
  for (const [symbol, exp] of expected) {
    if (exp > EPS && !found.has(symbol)) issues.push({ kind: "closed_position", symbol, quantity: exp });
  }

  // Efectivo: el anterior más lo que entró y salió según los movimientos nuevos.
  if (batch.cash != null) {
    const exp = prev.cash + between.reduce((s, t) => s + (t.amount ?? 0), 0);
    const diff = batch.cash - exp;
    if (Math.abs(diff) >= 1) issues.push({ kind: "cash_gap", expected: exp, found: batch.cash, diff });
  }
  return { newTransactions: fresh, duplicates, issues };
}

/** En un mismo día, primero lo que suma (aportes, compras) y después lo que resta. */
const ORDER: Partial<Record<Transaction["type"], number>> = { deposit: 0, transfer_in: 1, buy: 1, split: 1, sell: 3, transfer_out: 3, withdrawal: 4 };
export const byDateThenInflows = (a: Transaction, b: Transaction) => a.date.localeCompare(b.date) || (ORDER[a.type] ?? 2) - (ORDER[b.type] ?? 2);

/**
 * Controla que los movimientos "cierren": que no se venda más de lo que había y
 * que la cantidad resultante coincida con los saldos que informan los documentos.
 * `start` es el punto de partida conocido (último corte guardado o el de esta carga).
 */
export function continuityIssues(
  start: { asOf: string; holdings: Holding[] } | null,
  transactions: Transaction[],
  checkpoints: { symbol: string; date: string; quantity: number }[] = [],
): Issue[] {
  if (!start) return [];
  const qty = new Map<string, number>();
  const price = new Map<string, number>();
  for (const h of start.holdings) {
    if (isCash(h)) continue;
    qty.set(h.symbol, h.quantity);
    const p = h.price ?? (h.marketValue != null && h.quantity ? h.marketValue / h.quantity : null);
    if (p) price.set(h.symbol, p);
  }
  const txs = transactions.filter((t) => t.date > start.asOf && t.symbol && t.quantity).sort(byDateThenInflows);
  const cps = checkpoints.filter((c) => c.date > start.asOf).sort((a, b) => a.date.localeCompare(b.date));
  const checked = new Set(cps.map((c) => c.symbol));
  const over = new Map<string, Extract<Issue, { kind: "oversold" }>>();
  const gaps: Issue[] = [];
  const since = new Map<string, string>();
  let ci = 0;
  const closeUpTo = (date: string | null) => {
    while (ci < cps.length && (date == null || cps[ci].date < date)) {
      const c = cps[ci++];
      const have = qty.get(c.symbol) ?? 0;
      const diff = c.quantity - have;
      // Tolerancia: el saldo es de fin de día y la cuotaparte se toma del último movimiento.
      if (Math.abs(diff) > Math.max(0.02 * Math.max(c.quantity, Math.abs(have)), 1e-6)) {
        gaps.push({ kind: "balance_gap", symbol: c.symbol, since: since.get(c.symbol) ?? start.asOf, date: c.date, expected: have, found: c.quantity, amount: diff * (price.get(c.symbol) ?? 0) });
        qty.set(c.symbol, c.quantity);
      }
      since.set(c.symbol, c.date);
    }
  };
  for (const t of txs) {
    closeUpTo(t.date);
    const s = t.symbol!;
    const q = qty.get(s) ?? 0;
    if (t.price) price.set(s, t.price);
    if (t.type === "buy" || t.type === "transfer_in" || t.type === "split") qty.set(s, q + t.quantity!);
    else if (t.type === "sell" || t.type === "transfer_out") {
      const short = t.quantity! - Math.max(q, 0);
      // Con saldos del documento para comparar, el faltante se informa ahí (y puede quedar negativo).
      if (checked.has(s)) { qty.set(s, q - t.quantity!); continue; }
      if (short > Math.max(0.01 * t.quantity!, 1e-6)) {
        const cur = over.get(s) ?? { kind: "oversold" as const, symbol: s, from: t.date, to: t.date, count: 0, quantity: 0, amount: 0 };
        cur.to = t.date; cur.count++; cur.quantity += short;
        cur.amount += short * (t.price ?? (t.amount != null ? Math.abs(t.amount) / t.quantity! : price.get(s) ?? 0));
        over.set(s, cur);
      }
      qty.set(s, Math.max(q - t.quantity!, 0));
    }
  }
  closeUpTo(null);
  return [...gaps, ...over.values()];
}

/** Movimiento que registra un split confirmado por el usuario (sin plata de por medio). */
export function splitTransaction(issue: Extract<Issue, { kind: "split" | "reverse_split" }>, date: string): Transaction {
  const delta = issue.to - issue.from;
  return {
    date,
    type: "split",
    symbol: issue.symbol,
    quantity: delta,
    price: null,
    fees: null,
    amount: 0,
    currency: null,
    description: issue.kind === "split" ? `Split ${issue.factor}:1` : `Contrasplit 1:${issue.factor}`,
  };
}

/** Diferencia de efectivo que el usuario decide registrar (ej. intereses del money market). */
export function cashAdjustment(issue: Extract<Issue, { kind: "cash_gap" }>, date: string): Transaction {
  return {
    date,
    type: issue.diff > 0 ? "interest" : "fee",
    symbol: null,
    quantity: null,
    price: null,
    fees: null,
    amount: issue.diff,
    currency: null,
    description: "Ajuste de efectivo confirmado al cargar documentos",
  };
}

const dmy = (d: string) => d.split("-").reverse().join("/");

export function describeIssue(i: Issue, fmt: (n: number) => string = (n) => n.toLocaleString("es-AR"), cur: (n: number) => string = (n) => fmt(Math.round(n))): string {
  switch (i.kind) {
    case "balance_gap": {
      const range = i.since ? `entre el ${dmy(i.since)} y el ${dmy(i.date)}` : `antes del ${dmy(i.date)}`;
      return i.amount > 0
        ? `Los movimientos no cierran con el saldo del ${dmy(i.date)}: faltan ingresos por unos ${cur(i.amount)} ${range}. Revisá que el reporte de ese período esté completo (suele faltar el primer día) antes de confirmar.`
        : `Los movimientos no cierran con el saldo del ${dmy(i.date)}: faltan retiros por unos ${cur(-i.amount)} ${range}. Revisá que el reporte de ese período esté completo antes de confirmar.`;
    }
    case "oversold": return `${i.symbol}: ${i.from === i.to ? `el ${dmy(i.from)}` : `entre el ${dmy(i.from)} y el ${dmy(i.to)}`} sale más de lo que había (unos ${cur(i.amount)} de más en ${i.count} movimiento${i.count === 1 ? "" : "s"}). Falta alguna compra o ingreso anterior: revisá que estén todos los reportes.`;
    case "split": return `${i.symbol} pasó de ${fmt(i.from)} a ${fmt(i.to)} sin una compra registrada. ¿Fue un split ${i.factor}:1?`;
    case "reverse_split": return `${i.symbol} pasó de ${fmt(i.from)} a ${fmt(i.to)}. ¿Fue un contrasplit 1:${i.factor}?`;
    case "quantity_mismatch": return `${i.symbol}: se esperaban ${fmt(i.expected)} y el documento dice ${fmt(i.found)}. Puede faltar una operación.`;
    case "new_position": return `${i.symbol} aparece con ${fmt(i.quantity)} y no hay compra registrada.`;
    case "closed_position": return `${i.symbol} (${fmt(i.quantity)}) ya no figura en el documento. ¿Se vendió o transfirió?`;
    case "cash_gap": return `El efectivo no cuadra por ${fmt(Math.round(i.diff * 100) / 100)} (esperado ${fmt(Math.round(i.expected))}, documento ${fmt(Math.round(i.found))}). Suele ser interés del money market o un movimiento que falta.`;
    case "missing_date": return "No se encontró la fecha del documento.";
    case "older_than_last": return `El documento es del ${dmy(i.asOf)}, anterior al último corte (${dmy(i.last)}). Se guarda como historial.`;
  }
}
