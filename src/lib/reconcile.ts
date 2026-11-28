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

export function reconcile(prev: PreviousState | null, existingKeys: Set<string>, batch: CanonicalImport, existing: Transaction[] = []): Reconciliation {
  const issues: Issue[] = [];
  const fresh: Transaction[] = [];
  let duplicates = 0;
  // Ya guardado: el mismo movimiento exacto, o la misma compra/venta con otro detalle
  // (mismo día, instrumento y total: ej. la orden completa vs sus ejecuciones parciales).
  const known = existing.length ? alreadyStored(batch.transactions.filter((t) => !existingKeys.has(txKey(t))), existing) : new Set<Transaction>();
  for (const t of batch.transactions) {
    if (existingKeys.has(txKey(t)) || known.has(t)) duplicates++;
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

export function describeIssue(i: Issue, fmt: (n: number) => string = (n) => n.toLocaleString("es-AR")): string {
  switch (i.kind) {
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
