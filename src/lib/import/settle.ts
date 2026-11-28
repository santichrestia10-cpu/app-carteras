/**
 * Cierre de una carga: compara lo combinado con lo ya guardado, controla que los
 * movimientos cierren y, en billeteras, deja como corte el último saldo informado.
 * Es puro (no toca la base) para poder probarlo con casos reales.
 */
import type { CanonicalImport, HistoryPoint, Transaction } from "../model";
import { buildState } from "../portfolio";
import { continuityIssues, reconcile, type PreviousState, type Reconciliation } from "../reconcile";
import { anchorWallet, dropPhantomTwins, openingBalance, type WalletInfo } from "./wallet";

const dmy = (d: string) => d.split("-").reverse().join("/");
const dayBefore = (d: string) => new Date(Date.parse(d) - 86400_000).toISOString().slice(0, 10);

export function settle(args: {
  batch: CanonicalImport;
  wallet: WalletInfo | null;
  prev: PreviousState | null;
  keys: Set<string>;
  stored: Transaction[];
  history: HistoryPoint[];
}): { rec: Reconciliation; notes: string[] } {
  const { batch, wallet, prev, keys, stored, history } = args;
  const notes: string[] = [];

  // Primera carga de una billetera: el saldo de la carta entra como aporte inicial.
  const opening = wallet && !prev && !stored.length ? openingBalance(batch, wallet) : null;
  if (opening) batch.transactions = [...opening, ...batch.transactions];
  let rec = reconcile(prev, keys, batch, stored);

  // ¿Los movimientos cierran? Se parte del último corte guardado o, si no hay, del de esta carga.
  const start = prev ? { asOf: prev.asOf, holdings: prev.holdings }
    : opening ? { asOf: dayBefore(batch.asOf!), holdings: [] }
    : batch.holdings.length && batch.asOf ? { asOf: batch.asOf, holdings: batch.holdings } : null;
  const checkpoints = (wallet?.checkpoints ?? []).map((c) => ({ symbol: wallet!.symbol, date: c.date, quantity: c.quantity }));
  let continuity = continuityIssues(start, rec.newTransactions, checkpoints);

  if (wallet) {
    // Una fila leída dos veces que impide cerrar con el saldo del documento: se saca.
    for (let i = 0; i < 5; i++) {
      const fix = dropPhantomTwins(rec.newTransactions, wallet.symbol, continuity);
      if (!fix.dropped.length) break;
      const kept = new Set(fix.transactions);
      const fresh = new Set(rec.newTransactions);
      batch.transactions = batch.transactions.filter((t) => !fresh.has(t) || kept.has(t));
      rec.newTransactions = fix.transactions;
      fix.dropped.forEach((t) => notes.push(`Se descartó una operación repetida del ${dmy(t.date)} (${(t.description ?? "").replace(/\s*\(.*$/, "") || t.type}): figuraba dos veces y, sin la repetida, los movimientos cierran con el saldo del documento.`));
      continuity = continuityIssues(start, rec.newTransactions, checkpoints);
    }
    // El último saldo informado pasa a ser el corte; los anteriores, puntos del historial.
    const lastDate = wallet.checkpoints.at(-1)?.date ?? "";
    const tracked = !continuity.length && start
      ? buildState(start, rec.newTransactions.filter((t) => t.date <= lastDate)).positions.find((p) => p.symbol === wallet.symbol)?.costBasis ?? null
      : null;
    anchorWallet(batch, wallet, history, tracked);
    rec = reconcile(prev, keys, batch, stored);
    // La cantidad del fondo ya se controla contra los saldos del documento.
    rec.issues = rec.issues.filter((i) => !("symbol" in i) || i.symbol !== wallet.symbol);
  }
  rec.issues.push(...continuity);
  return { rec, notes };
}
