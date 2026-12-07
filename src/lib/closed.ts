/**
 * Posiciones cerradas: de cada activo del que ya se salió, cuánto se ganó o perdió, cuánto
 * tiempo se lo tuvo y qué se cobró mientras tanto. Se arma desde los movimientos, emparejando
 * cada venta con las compras más viejas (PEPS: primero entrado, primero salido).
 *
 * Cuando el broker no informa cantidades (solo montos, como Inviu), no se puede saber por los
 * movimientos si una venta cerró la posición: se mira el corte siguiente (si el activo ya no
 * está, se cerró) o, sin cortes, las posiciones actuales.
 */
import type { AssetType, Holding, Transaction } from "./model";

const EPS = 1e-6;
const DAY = 86400_000;
/** Transferencias recibidas que son ingresos en especie (rendimientos, airdrops): costo cero. */
const IN_KIND = /rendimiento|airdrop|premio|regalo|distribuci|recompensa|reward|staking|launchpool/i;
/** El fondo de una billetera (Mercado Pago, cuenta remunerada): es plata, no una inversión que se cierra. */
const WALLET_LEG = /cuotapartes|saldo inicial en el fondo/i;
/** Costo cargado a mano por el usuario (reemplaza al lote inicial del corte). */
export const MANUAL_COST = /cargado a mano/i;

export interface Sale {
  date: string;
  quantity: number | null;
  proceeds: number;
  /** Costo de lo vendido (null si algún lote no tiene costo conocido). */
  cost: number | null;
  result: number | null;
  /** Fecha de compra del lote más viejo que se vendió. */
  since: string;
}

export interface ClosedPosition {
  symbol: string;
  name: string | null;
  assetType: AssetType;
  /** Moneda en la que cotiza (ARS = cotiza en el país). */
  currency: string | null;
  start: string;
  end: string;
  days: number;
  /** Cantidad total vendida (null si el broker no informa cantidades). */
  quantity: number | null;
  cost: number | null;
  costUnknown: boolean;
  proceeds: number;
  fees: number;
  /** Dividendos, cupones, intereses y devoluciones de capital cobrados mientras se tuvo. */
  income: number;
  /** Retenciones de impuestos (negativo). */
  withholding: number;
  /** Venta + cobros − costo (sin retenciones). */
  result: number | null;
  returnPct: number | null;
  annualizedPct: number | null;
  /** Qué habría dado el mismo dinero en el índice de referencia en el mismo período. */
  benchmark: { result: number; diff: number } | null;
  sales: Sale[];
  buys: number;
  /** Se salió transfiriendo el activo a otra cuenta: no hay precio de salida. */
  transferredOut: boolean;
  /** El cierre se dedujo de un corte o de las posiciones actuales (no de las cantidades). */
  inferred: boolean;
}

export interface OpenRealized {
  symbol: string;
  sales: Sale[];
  result: number | null;
}

export interface ClosedSummary {
  result: number;
  known: number;
  unknown: number;
  wins: number;
  losses: number;
  best: ClosedPosition | null;
  worst: ClosedPosition | null;
  avgDays: number | null;
  fees: number;
  income: number;
  withholding: number;
  /** Suma de "vs índice" de las posiciones que lo tienen. */
  benchmarkDiff: number | null;
  years: number[];
}

type Lot = { date: string; quantity: number | null; cost: number | null };

interface Episode {
  start: string;
  lots: Lot[];
  qty: number;
  qtyKnown: boolean;
  cost: number;
  costUnknown: boolean;
  proceeds: number;
  fees: number;
  income: number;
  withholding: number;
  sales: Sale[];
  buys: number;
  /** Compras tal como se hicieron (los lotes se van consumiendo con las ventas). */
  bought: { date: string; cost: number | null }[];
  transferredOut: boolean;
}

const daysBetween = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / DAY));
const ORDER: Partial<Record<Transaction["type"], number>> = { buy: 0, transfer_in: 0, split: 1, dividend: 2, interest: 2, capital_return: 2, tax: 3, sell: 4, transfer_out: 4 };

function newEpisode(start: string): Episode {
  return { start, lots: [], qty: 0, qtyKnown: true, cost: 0, costUnknown: false, proceeds: 0, fees: 0, income: 0, withholding: 0, sales: [], buys: 0, bought: [], transferredOut: false };
}

/** Costo de una compra o transferencia recibida (null si no se puede saber). */
function lotCost(t: Transaction): number | null {
  if (t.type === "buy") {
    if (t.amount != null && t.amount !== 0) return Math.abs(t.amount);
    if (t.price != null && t.quantity) return t.price * t.quantity + (t.fees ?? 0);
    return null;
  }
  if (t.price != null && t.quantity) return t.price * t.quantity + (t.fees ?? 0);
  if (t.amount) return Math.abs(t.amount);
  return IN_KIND.test(t.description ?? "") ? 0 : null;
}

function saleProceeds(t: Transaction): number {
  if (t.amount != null && t.amount !== 0) return t.amount;
  if (t.price != null && t.quantity) return t.price * t.quantity - (t.fees ?? 0);
  return 0;
}

export interface ClosedInput {
  transactions: Transaction[];
  /** Todos los cortes con sus tenencias, en cualquier orden. */
  snapshots: { asOf: string; holdings: Holding[] }[];
  /** Símbolos con posición abierta hoy. */
  openSymbols: Set<string>;
  /** Cierre del índice en una fecha (para comparar); si falta, no se compara. */
  benchClose?: (date: string) => number | null;
}

export interface ClosedResult {
  closed: ClosedPosition[];
  openRealized: OpenRealized[];
  /** Tipo y moneda de cada activo visto en algún corte (para clasificar). */
  meta: Record<string, { assetType: AssetType; currency: string | null }>;
}

export function closedPositions(input: ClosedInput): ClosedResult {
  const snaps = [...input.snapshots].sort((a, b) => a.asOf.localeCompare(b.asOf));
  const bySymbol = new Map<string, Transaction[]>();
  for (const t of input.transactions) {
    if (!t.symbol || !(t.type in ORDER)) continue;
    const list = bySymbol.get(t.symbol);
    if (list) list.push(t); else bySymbol.set(t.symbol, [t]);
  }
  // Nombre y tipo de cada activo, del corte más reciente que lo tenga.
  const meta = new Map<string, { name: string | null; assetType: AssetType; currency: string | null }>();
  for (const s of snaps) for (const h of s.holdings) meta.set(h.symbol, { name: h.name ?? null, assetType: h.assetType, currency: h.currency ?? null });

  const closed: ClosedPosition[] = [];
  const openRealized: OpenRealized[] = [];
  const bought = new Map<ClosedPosition, { date: string; cost: number | null }[]>();

  for (const [symbol, txs] of bySymbol) {
    if (txs.some((t) => (t.type === "buy" || t.type === "sell") && WALLET_LEG.test(t.description ?? ""))) continue;
    txs.sort((a, b) => a.date.localeCompare(b.date) || (ORDER[a.type] ?? 2) - (ORDER[b.type] ?? 2));
    let ep: Episode | null = null;
    let lastClosed: ClosedPosition | null = null;
    const firstTrade = txs.find((t) => t.type === "buy" || t.type === "transfer_in")?.date ?? null;
    // Lo que ya se tenía antes del historial: el primer corte que lo lista es el lote inicial.
    const opening = snaps.find((s) => s.holdings.some((h) => h.symbol === symbol && h.assetType !== "cash" && h.quantity > EPS));
    const manual = txs.some((t) => t.type === "transfer_in" && MANUAL_COST.test(t.description ?? ""));
    if (opening && !manual && (!firstTrade || opening.asOf < firstTrade)) {
      const h = opening.holdings.find((x) => x.symbol === symbol)!;
      ep = newEpisode(opening.asOf);
      ep.lots.push({ date: opening.asOf, quantity: h.quantity, cost: h.costBasis ?? null });
      ep.bought.push({ date: opening.asOf, cost: h.costBasis ?? null });
      ep.qty = h.quantity;
      if (h.costBasis != null) ep.cost += h.costBasis; else ep.costUnknown = true;
    }

    const finish = (end: string, inferred: boolean) => {
      if (!ep) return;
      const e = ep;
      const m = meta.get(symbol);
      lastClosed = {
        symbol, name: m?.name ?? null, assetType: m?.assetType ?? "other", currency: m?.currency ?? txs[0].currency ?? null,
        start: e.start, end, days: daysBetween(e.start, end),
        quantity: e.qtyKnown ? e.sales.reduce((s, x) => s + (x.quantity ?? 0), 0) : null,
        cost: e.costUnknown ? null : e.cost, costUnknown: e.costUnknown, proceeds: e.proceeds, fees: e.fees, income: e.income, withholding: e.withholding,
        result: null, returnPct: null, annualizedPct: null, benchmark: null,
        sales: e.sales, buys: e.buys, transferredOut: e.transferredOut, inferred,
      };
      closed.push(lastClosed);
      bought.set(lastClosed, e.bought);
      ep = null;
    };

    for (let i = 0; i < txs.length; i++) {
      const t = txs[i];
      if (t.type === "buy" || t.type === "transfer_in") {
        if (!ep) ep = newEpisode(t.date);
        const cost = lotCost(t);
        ep.lots.push({ date: t.date, quantity: t.quantity ?? null, cost });
        ep.bought.push({ date: t.date, cost });
        ep.buys++;
        if (t.quantity) ep.qty += t.quantity; else ep.qtyKnown = false;
        if (cost != null) ep.cost += cost; else ep.costUnknown = true;
        if (t.type === "buy") ep.fees += Math.abs(t.fees ?? 0);
        continue;
      }
      if (t.type === "split") {
        if (ep && t.quantity && ep.qty > EPS) {
          const k = (ep.qty + t.quantity) / ep.qty;
          ep.lots.forEach((l) => { if (l.quantity != null) l.quantity *= k; });
          ep.qty += t.quantity;
        }
        continue;
      }
      if (t.type === "dividend" || t.type === "interest" || t.type === "capital_return") {
        const amt = t.amount ?? 0;
        if (ep) ep.income += amt;
        else if (lastClosed) (lastClosed as ClosedPosition).income += amt;
        continue;
      }
      if (t.type === "tax") {
        const amt = t.amount ?? 0;
        if (ep) ep.withholding += amt;
        else if (lastClosed) (lastClosed as ClosedPosition).withholding += amt;
        continue;
      }
      // Venta o transferencia enviada.
      if (!ep) {
        // Se vendió algo cuya compra no está en el historial: posición con costo desconocido.
        ep = newEpisode(t.date);
        ep.lots.push({ date: t.date, quantity: t.quantity ?? null, cost: null });
        ep.bought.push({ date: t.date, cost: null });
        ep.qty = t.quantity ?? 0;
        if (!t.quantity) ep.qtyKnown = false;
        ep.costUnknown = true;
      }
      const proceeds = t.type === "sell" ? saleProceeds(t) : 0;
      if (t.type === "transfer_out") ep.transferredOut = true;
      if (t.type === "sell") ep.fees += Math.abs(t.fees ?? 0);
      ep.proceeds += proceeds;
      const sale: Sale = { date: t.date, quantity: t.quantity ?? null, proceeds, cost: null, result: null, since: ep.lots[0]?.date ?? ep.start };
      if (ep.qtyKnown && t.quantity) {
        // PEPS: se consumen los lotes más viejos.
        let left = Math.min(t.quantity, ep.qty);
        let cost = 0, unknown = false;
        while (left > EPS && ep.lots.length) {
          const l = ep.lots[0];
          const q = l.quantity ?? 0;
          const take = Math.min(left, q);
          if (l.cost == null) unknown = true; else cost += q > 0 ? (l.cost * take) / q : 0;
          l.quantity = q - take;
          if (l.cost != null && q > 0) l.cost -= (l.cost * take) / q;
          left -= take;
          if ((l.quantity ?? 0) <= EPS) ep.lots.shift();
        }
        ep.qty -= Math.min(t.quantity, ep.qty);
        sale.cost = unknown ? null : cost;
        sale.result = unknown || t.type !== "sell" ? null : proceeds - cost;
      } else {
        ep.qtyKnown = false;
      }
      ep.sales.push(sale);

      // ¿Cerró la posición?
      const laterBuy = txs.slice(i + 1).find((x) => x.type === "buy" || x.type === "transfer_in")?.date ?? null;
      if (ep.qtyKnown) {
        if (ep.qty <= EPS) finish(t.date, false);
        continue;
      }
      const nextSnap = snaps.find((s) => s.asOf >= t.date && (!laterBuy || s.asOf < laterBuy));
      // Si vienen más ventas antes de la próxima compra, la posición siguió (aunque un corte no la liste): se cierra en la última.
      const moreSales = txs.slice(i + 1).some((x) => (x.type === "sell" || x.type === "transfer_out") && (!laterBuy || x.date < laterBuy));
      if (moreSales) continue;
      if (nextSnap) {
        const still = nextSnap.holdings.some((h) => h.symbol === symbol && h.quantity > EPS);
        if (!still) { finish(t.date, true); continue; }
      } else if (!laterBuy && !input.openSymbols.has(symbol)) {
        finish(t.date, true);
        continue;
      }
    }

    if (ep) {
      const e: Episode = ep;
      if (e.sales.length) {
        // Posición abierta con ventas parciales: solo se sabe el resultado cuando hay cantidades.
        const known = e.sales.filter((s) => s.result != null);
        openRealized.push({ symbol, sales: e.sales, result: known.length ? known.reduce((s, x) => s + x.result!, 0) : null });
      }
    }
  }

  // Métricas de cada posición cerrada (recién acá: los cobros pueden llegar después del cierre).
  for (const c of closed) {
    if (c.cost == null || c.transferredOut) continue;
    c.result = c.proceeds + c.income - c.cost;
    c.returnPct = c.cost ? c.result / c.cost : null;
    c.annualizedPct = c.returnPct != null && c.days >= 1 && c.returnPct > -1 ? Math.pow(1 + c.returnPct, 365 / c.days) - 1 : null;
    if (input.benchClose && c.cost > 0) {
      const endClose = input.benchClose(c.end);
      let value = 0, ok = endClose != null && endClose > 0;
      for (const l of bought.get(c) ?? []) {
        const k = input.benchClose(l.date);
        if (k == null || k <= 0 || l.cost == null) { ok = false; break; }
        value += l.cost * (endClose! / k);
      }
      if (ok) c.benchmark = { result: value - c.cost, diff: c.result - (value - c.cost) };
    }
    if (c.sales.some((s) => s.result == null)) {
      // Sin cantidades, el resultado se reparte entre las ventas según lo cobrado.
      const total = c.sales.reduce((s, x) => s + x.proceeds, 0);
      c.sales.forEach((s) => { s.result = total ? (c.result! * s.proceeds) / total : c.result! / c.sales.length; s.cost = s.proceeds - s.result; });
    }
  }

  closed.sort((a, b) => b.end.localeCompare(a.end) || a.symbol.localeCompare(b.symbol));
  const metaOut: ClosedResult["meta"] = {};
  for (const [sym, m] of meta) metaOut[sym] = { assetType: m.assetType, currency: m.currency };
  for (const [sym, list] of bySymbol) if (!metaOut[sym]) metaOut[sym] = { assetType: "other", currency: list[0].currency ?? null };
  return { closed, openRealized, meta: metaOut };
}

export function summarize(closed: ClosedPosition[]): ClosedSummary {
  const known = closed.filter((c) => c.result != null);
  const result = known.reduce((s, c) => s + c.result!, 0);
  const withBench = known.filter((c) => c.benchmark);
  const best = known.length ? known.reduce((a, b) => (b.result! > a.result! ? b : a)) : null;
  const worst = known.length ? known.reduce((a, b) => (b.result! < a.result! ? b : a)) : null;
  return {
    result,
    known: known.length,
    unknown: closed.length - known.length,
    wins: known.filter((c) => c.result! > 0).length,
    losses: known.filter((c) => c.result! < 0).length,
    best, worst,
    avgDays: closed.length ? Math.round(closed.reduce((s, c) => s + c.days, 0) / closed.length) : null,
    fees: closed.reduce((s, c) => s + c.fees, 0),
    income: closed.reduce((s, c) => s + c.income, 0),
    withholding: closed.reduce((s, c) => s + c.withholding, 0),
    benchmarkDiff: withBench.length ? withBench.reduce((s, c) => s + c.benchmark!.diff, 0) : null,
    years: [...new Set(closed.map((c) => c.end.slice(0, 4)))].map(Number).sort((a, b) => b - a),
  };
}

/** Tiempo de tenencia en palabras: "3 meses", "1 año y 7 meses". */
export function holdingLabel(days: number): string {
  if (days < 31) return days === 1 ? "1 día" : `${days} días`;
  const months = Math.round(days / 30.4375);
  if (months < 12) return `${months} ${months === 1 ? "mes" : "meses"}`;
  const y = Math.floor(months / 12), m = months % 12;
  const ys = `${y} ${y === 1 ? "año" : "años"}`;
  return m ? `${ys} y ${m} ${m === 1 ? "mes" : "meses"}` : ys;
}
