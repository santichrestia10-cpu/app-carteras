/**
 * Billeteras y cuentas remuneradas (ej. Mercado Pago): toda la plata está en un
 * fondo, y el reporte lista suscripciones, rescates y el rendimiento de cada día.
 *
 * La IA lee esas filas de formas distintas según el archivo (aporte/retiro en
 * uno, compra/venta en otro). Acá se llevan todas a una sola forma, para que:
 *  - el mismo movimiento en dos reportes (uno anual y otro trimestral) se
 *    reconozca y se cuente una vez;
 *  - la posición se siga por cuotapartes, que es lo que permite valuarla bien;
 *  - el rendimiento diario no se cuente dos veces (ya está en la cuotaparte).
 */
import type { CanonicalImport, HistoryPoint, Holding, ParsedDocument, Transaction } from "../model";
import { txKey } from "../keys";
import type { Issue } from "../reconcile";
import { canonSymbol } from "./dedupe";

const SUBS = /suscrip/i;
const RESC = /rescate/i;
const YIELD = /rendimiento/i;

/** Saldo que informa un reporte a una fecha, expresado en cuotapartes. */
export interface Checkpoint {
  date: string;
  quantity: number;
  fileName: string;
}

export interface WalletInfo {
  /** Símbolo del fondo donde está la plata. */
  symbol: string;
  checkpoints: Checkpoint[];
}

const text = (t: Transaction) => `${t.description ?? ""}`;
const isFund = (t: Transaction) => SUBS.test(text(t)) || RESC.test(text(t));
const isYield = (t: Transaction) => YIELD.test(text(t)) && !isFund(t) && (t.type === "interest" || t.type === "dividend" || t.type === "other");
const funds = (d: ParsedDocument) => d.data.holdings.filter((h) => h.assetType !== "cash");

/** ¿La carga es de una billetera con todo en un fondo? Devuelve el símbolo del fondo. */
export function detectWallet(docs: ParsedDocument[]): string | null {
  const rows = docs.flatMap((d) => d.data.transactions);
  const fund = rows.filter(isFund);
  if (fund.length < 3) return null;
  const others = rows.filter((t) => !isFund(t) && !isYield(t));
  if (others.length > rows.length * 0.1) return null;
  const held = [...new Set(docs.flatMap(funds).map((h) => canonSymbol(h.symbol)))];
  const used = fund.flatMap((t) => (t.symbol ? [canonSymbol(t.symbol)] : []));
  const distinct = [...new Set([...held, ...used])];
  // Dos formas de escribir el mismo fondo ("Mercado Fondo" / "MERCADO FONDO") son uno solo.
  const names = new Set(distinct.map((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "")));
  if (names.size > 1) return null;
  if (held.length) return held[0];
  if (!used.length) return "FONDO";
  const count = new Map<string, number>();
  used.forEach((s) => count.set(s, (count.get(s) ?? 0) + 1));
  return [...count].sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * Lleva los documentos de una billetera a una sola forma (modifica `docs`).
 * Hay que llamarla antes de convertir monedas. Devuelve null si no es una billetera.
 */
export function normalizeWallet(docs: ParsedDocument[]): WalletInfo | null {
  const symbol = detectWallet(docs);
  if (!symbol) return null;
  const checkpoints: Checkpoint[] = [];
  const money = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 0 });

  for (const d of docs) {
    const cashHoldings = d.data.holdings.filter((h) => h.assetType === "cash");
    const balance = cashHoldings.length ? cashHoldings.reduce((s, h) => s + (h.marketValue ?? h.quantity), 0) : d.data.cash ?? null;
    const hadFundRows = d.data.transactions.some(isFund);
    const rows = [...d.data.transactions].sort((a, b) => a.date.localeCompare(b.date));
    const unit = (t: Transaction) => (t.quantity && t.amount ? Math.abs(t.amount) / Math.abs(t.quantity) : t.price ?? null);
    // Valor de la cuotaparte más cercano a una fecha, para las filas que no lo traen.
    const priced = rows.filter(isFund).map((t) => ({ date: t.date, price: unit(t) })).filter((p): p is { date: string; price: number } => !!p.price && p.price > 0);
    const priceAt = (date: string) => priced.filter((p) => p.date <= date).at(-1)?.price ?? priced[0]?.price ?? null;

    const out: Transaction[] = [];
    let yields = 0, yieldTotal = 0;
    for (const t of rows) {
      if (isYield(t)) { yields++; yieldTotal += Math.abs(t.amount ?? 0); continue; }
      if (!isFund(t)) { out.push(t); continue; }
      const amount = Math.abs(t.amount ?? (t.price ?? 0) * (t.quantity ?? 0));
      if (!amount) continue;
      const price = unit(t) ?? priceAt(t.date);
      const quantity = t.quantity ? Math.abs(t.quantity) : price ? amount / price : null;
      const common = { date: t.date, currency: t.currency ?? null, fees: null };
      const inflow = SUBS.test(text(t));
      // Lo que agrega la app para cerrar un reporte cortado se sigue reconociendo (ver mercadoPago.ts).
      const opening = /saldo al inicio/i.test(text(t));
      const undetailed = /no detallad/i.test(text(t));
      const cashLeg: Transaction = { ...common, type: inflow ? "deposit" : "withdrawal", symbol: null, quantity: null, price: null, amount: inflow ? amount : -amount,
        description: opening ? "Saldo inicial" : `${inflow ? "Ingreso al fondo" : "Retiro del fondo"}${undetailed ? " (no detallado en el reporte)" : ""}` };
      // Sin cuotapartes ni precio no se puede seguir la posición: queda solo como aporte o retiro.
      if (!quantity) { out.push(cashLeg); continue; }
      const fundLeg: Transaction = { ...common, type: inflow ? "buy" : "sell", symbol, quantity, price: amount / quantity, amount: inflow ? -amount : amount, description: inflow ? "Suscripción de cuotapartes" : "Rescate de cuotapartes" };
      // Orden dentro del día: primero entra la plata, después se suscribe; se rescata y después sale.
      out.push(...(inflow ? [cashLeg, fundLeg] : [fundLeg, cashLeg]));
    }

    // El "dinero disponible" es la misma plata que está en el fondo: no se suma como efectivo.
    // El saldo inicial se toma como costo: la ganancia se mide desde que empieza el seguimiento.
    const holdings: Holding[] = funds(d).map((h) => ({
      ...h, symbol, assetType: h.assetType === "other" ? "fund" : h.assetType,
      costBasis: h.costBasis ?? h.marketValue ?? (h.price != null ? h.price * h.quantity : null),
    }));
    if (d.data.asOf && holdings.length) {
      // La carta de saldos trae las cuotapartes exactas.
      checkpoints.push({ date: d.data.asOf, quantity: holdings.reduce((q, h) => q + h.quantity, 0), fileName: d.fileName });
    } else if (hadFundRows && balance != null && balance >= 0 && d.data.asOf) {
      const price = priceAt(d.data.asOf);
      if (price) checkpoints.push({ date: d.data.asOf, quantity: balance / price, fileName: d.fileName });
    }
    d.data = { ...d.data, holdings, transactions: out, cash: null };
    if (!holdings.length && d.kind !== "unknown") d.kind = "transactions";
    // En los reportes con lector propio no se avisa por archivo: es el funcionamiento normal.
    if (yields && !d.period) d.warnings = [...d.warnings, `Rendimientos diarios (${yields} líneas, ${d.data.currency} ${money(yieldTotal)}): no se cargan como movimientos porque ya están en el valor de la cuotaparte.`];
  }
  checkpoints.sort((a, b) => a.date.localeCompare(b.date));
  return { symbol, checkpoints };
}

const WALLET_PLATFORM = /mercado ?pago|ual[aá]|naranja ?x|personal pay|billetera|wallet/i;

/**
 * Carta de saldos de una billetera sin movimientos: trae el fondo y, aparte, el
 * "dinero disponible", que es la misma plata. Se deja solo el fondo (modifica `docs`).
 */
export function dropMirroredCash(docs: ParsedDocument[]): void {
  for (const d of docs) {
    if (!WALLET_PLATFORM.test(`${d.data.platform ?? ""} ${d.fileName}`)) continue;
    const held = funds(d);
    if (held.length !== 1) continue;
    const fundValue = held[0].marketValue ?? (held[0].price != null ? held[0].price * held[0].quantity : null);
    const cashHoldings = d.data.holdings.filter((h) => h.assetType === "cash");
    const cash = cashHoldings.length ? cashHoldings.reduce((s, h) => s + (h.marketValue ?? h.quantity), 0) : d.data.cash ?? null;
    if (!fundValue || !cash || Math.abs(cash - fundValue) / fundValue > 0.05) continue;
    d.data = { ...d.data, holdings: held, cash: null };
    d.warnings = [...d.warnings, "El dinero disponible es la misma plata que está en el fondo: se cuenta una sola vez."];
  }
}

type Gap = Extract<Issue, { kind: "balance_gap" }>;

/**
 * La IA a veces repite una fila al leer. Si los movimientos no cierran con el saldo
 * del documento y la diferencia es justo una operación que figura dos veces, la
 * repetida sobra: se saca (con su ingreso o retiro) y se avisa.
 */
export function dropPhantomTwins(transactions: Transaction[], symbol: string, issues: Issue[]): { transactions: Transaction[]; dropped: Transaction[] } {
  const dropped: Transaction[] = [];
  let list = transactions;
  for (const g of issues.filter((i): i is Gap => i.kind === "balance_gap" && i.symbol === symbol)) {
    const diff = g.found - g.expected;
    const type = diff < 0 ? "buy" : "sell";
    const tol = Math.max(0.02 * Math.max(g.found, Math.abs(g.expected)), 1e-6);
    const inRange = (t: Transaction) => t.date <= g.date && (!g.since || t.date > g.since);
    const seen = new Map<string, number>();
    list.forEach((t) => seen.set(txKey(t), (seen.get(txKey(t)) ?? 0) + 1));
    const twin = [...list].reverse().find((t) => t.symbol === symbol && t.type === type && inRange(t) && (seen.get(txKey(t)) ?? 0) > 1 && Math.abs((t.quantity ?? 0) - Math.abs(diff)) <= tol);
    if (!twin) continue;
    const cashType = type === "buy" ? "deposit" : "withdrawal";
    const leg = [...list].reverse().find((t) => t.type === cashType && !t.symbol && t.date === twin.date && Math.abs(Math.abs(t.amount ?? 0) - Math.abs(twin.amount ?? 0)) < 0.005);
    dropped.push(twin);
    list = list.filter((t) => t !== twin && t !== leg);
  }
  return { transactions: list, dropped };
}

/**
 * Usa el último saldo informado por los documentos como corte de la cartera: así el
 * valor actual sale del propio reporte, aunque falte algún movimiento intermedio.
 * Los saldos anteriores quedan como puntos del historial. Modifica `batch` y `history`.
 */
export function anchorWallet(batch: CanonicalImport, wallet: WalletInfo, history: HistoryPoint[], costBasis: number | null): void {
  const fundTxs = batch.transactions.filter((t) => t.symbol === wallet.symbol && t.price);
  const priceAt = (date: string) => fundTxs.filter((t) => t.date <= date).at(-1)?.price ?? null;
  const points = wallet.checkpoints.map((c) => ({ ...c, price: priceAt(c.date) })).filter((c): c is Checkpoint & { price: number } => c.price != null);
  const last = points.at(-1);
  if (!last) return;
  // El corte es el saldo más reciente: el último informado o el que ya traía la carga.
  const replace = !batch.asOf || !batch.holdings.length || last.date > batch.asOf;
  const snapshotDate = replace ? last.date : batch.asOf!;
  const taken = new Set(history.map((h) => h.asOf));
  const add = (asOf: string, total: number) => { if (!taken.has(asOf) && asOf !== snapshotDate) { taken.add(asOf); history.push({ asOf, total, cash: 0 }); } };
  if (batch.asOf && batch.holdings.length) add(batch.asOf, batch.holdings.reduce((s, h) => s + (h.marketValue ?? (h.price ?? 0) * h.quantity), 0));
  points.forEach((c) => add(c.date, c.quantity * c.price));
  if (!replace) return;
  const prior = batch.holdings.find((h) => h.symbol === wallet.symbol);
  const value = last.quantity * last.price;
  batch.asOf = last.date;
  batch.cash = 0;
  batch.holdings = [{
    symbol: wallet.symbol, name: prior?.name ?? null, assetType: "fund", quantity: last.quantity, price: last.price, marketValue: value,
    costBasis: costBasis ?? value, currency: prior?.currency ?? fundTxs.at(-1)?.currency ?? null,
  }];
}

/**
 * Primera carga de una billetera: el saldo de la carta más antigua entra como
 * "saldo inicial" (un aporte y su suscripción), para que cuente como capital
 * aportado. Devuelve los dos movimientos, o null si no corresponde.
 */
export function openingBalance(batch: CanonicalImport, wallet: WalletInfo): Transaction[] | null {
  if (!batch.asOf || !batch.holdings.length) return null;
  const h = batch.holdings.find((x) => x.symbol === wallet.symbol);
  if (!h || !h.quantity || batch.transactions.some((t) => t.date <= batch.asOf!)) return null;
  const value = h.marketValue ?? (h.price ?? 0) * h.quantity;
  if (!value) return null;
  const common = { date: batch.asOf, currency: h.currency ?? null, fees: null };
  return [
    { ...common, type: "deposit", symbol: null, quantity: null, price: null, amount: value, description: "Saldo inicial" },
    { ...common, type: "buy", symbol: wallet.symbol, quantity: h.quantity, price: value / h.quantity, amount: -value, description: "Saldo inicial en el fondo" },
  ];
}
