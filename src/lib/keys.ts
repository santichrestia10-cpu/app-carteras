import type { Transaction } from "./model";

/** Clave para no cargar dos veces el mismo movimiento. */
export function txKey(t: Pick<Transaction, "date" | "type" | "symbol" | "quantity" | "amount">): string {
  const r = (n: number | null | undefined) => (n == null ? "" : Math.round(n * 100) / 100);
  return [t.date, t.type, t.symbol ?? "", r(t.quantity), r(t.amount)].join("|");
}
