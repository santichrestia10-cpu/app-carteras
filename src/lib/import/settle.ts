/**
 * Cierre de una carga: compara lo combinado con lo ya guardado, controla que los
 * movimientos cierren y, en billeteras, deja como corte el último saldo informado.
 * Es puro (no toca la base) para poder probarlo con casos reales.
 */
import type { CanonicalImport, HistoryPoint, Transaction } from "../model";
import { buildState } from "../portfolio";
import { byDateThenInflows, continuityIssues, reconcile, type PreviousState, type Reconciliation } from "../reconcile";
import { anchorWallet, dropPhantomTwins, openingBalance, type WalletInfo } from "./wallet";

const dmy = (d: string) => d.split("-").reverse().join("/");
const dayBefore = (d: string) => new Date(Date.parse(d) - 86400_000).toISOString().slice(0, 10);

/** Bancos, billeteras y exchanges cripto: solo dejan descargar uno o dos años de movimientos. */
const BANK_LIKE = /banco|bank|brubank|mercado ?pago|ual[aá]|naranja|personal ?pay|billetera|wallet|lemon|prex|cuenta dni|modo|binance|cripto|crypto|ripio|buenbit|belo|bybit|okx|kraken|coinbase/i;
export const isBankLike = (platform: string | null | undefined) => BANK_LIKE.test(platform ?? "");

export const OPENING_IMPLIED = "Saldo inicial (lo que ya había antes del primer movimiento cargado)";

/**
 * Banco o billetera, primera carga: los movimientos arrancan en una fecha (lo que deja descargar
 * el banco) pero la cuenta ya tenía plata de antes. Si no, ese saldo se vería como ganancia.
 * Se compara el valor del corte con lo que da reproducir los movimientos desde cero (a los precios
 * del corte): lo que sobra es lo que ya había, y entra como saldo inicial el día anterior al primer
 * movimiento. Devuelve el movimiento, o null si no corresponde.
 */
export function impliedOpening(batch: CanonicalImport): Transaction | null {
  if (!batch.asOf || !batch.holdings.length) return null;
  const txs = batch.transactions.filter((t) => t.date <= batch.asOf!).sort(byDateThenInflows);
  if (!txs.length || txs.some((t) => /saldo (inicial|al inicio)/i.test(t.description ?? ""))) return null;
  const unit = new Map(batch.holdings.map((h) => [h.symbol, h.marketValue != null && h.quantity ? h.marketValue / h.quantity : h.price ?? null]));
  const replay = buildState(null, txs);
  const replayed = replay.cash + replay.positions.reduce((s, p) => s + p.quantity * (unit.get(p.symbol) ?? p.lastKnownPrice ?? 0), 0);
  const snapshot = batch.holdings.reduce((s, h) => s + (h.marketValue ?? (h.price ?? 0) * h.quantity), 0);
  const missing = snapshot - replayed;
  if (missing < Math.max(1, 0.01 * snapshot)) return null;
  // Ya está en la moneda de la cartera (se calcula después de convertir).
  return { date: dayBefore(txs[0].date), type: "deposit", symbol: null, quantity: null, price: null, amount: missing, fees: null, currency: batch.currency, description: OPENING_IMPLIED };
}

export function settle(args: {
  batch: CanonicalImport;
  wallet: WalletInfo | null;
  prev: PreviousState | null;
  keys: Set<string>;
  stored: Transaction[];
  history: HistoryPoint[];
  /** Plataforma de la cartera (la que eligió el usuario), si la hay. */
  platform?: string | null;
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

  // Banco o billetera, primera carga: lo que ya había antes del primer movimiento es saldo inicial, no ganancia.
  if (!prev && !stored.length && (wallet || isBankLike(args.platform) || isBankLike(batch.platform))) {
    const open = impliedOpening(batch);
    if (open) {
      batch.transactions = [open, ...batch.transactions];
      rec = { ...rec, newTransactions: [open, ...rec.newTransactions] };
      const amount = open.amount!.toLocaleString("es-AR", { maximumFractionDigits: 0 });
      notes.push(`Los movimientos arrancan el ${dmy(batch.transactions[1]?.date ?? open.date)}, pero la cuenta ya tenía plata de antes (los bancos y billeteras solo dejan descargar uno o dos años). Esos ${amount} ${batch.currency} entran como saldo inicial al ${dmy(open.date)}, para que no se cuenten como ganancia.`);
    }
  }
  return { rec, notes };
}
