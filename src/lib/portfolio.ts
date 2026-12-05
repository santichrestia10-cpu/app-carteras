/**
 * Cálculos de la cartera a partir de lo guardado: el último corte de
 * tenencias más los movimientos posteriores, valuado con precios actuales.
 * No depende de la base ni de la plataforma: solo de los tipos canónicos.
 */
import type { AssetType, Holding, Transaction } from "./model";

export interface Position {
  symbol: string;
  name: string | null;
  assetType: AssetType;
  quantity: number;
  costBasis: number | null;
  /** Precio del documento, por si no hay cotización en vivo. */
  lastKnownPrice: number | null;
  currency: string | null;
}

export interface PortfolioState {
  positions: Position[];
  cash: number;
  realized: number;
  asOf: string | null;
}

const EPS = 1e-9;
const DAY_ORDER: Partial<Record<Transaction["type"], number>> = { deposit: 0, transfer_in: 1, buy: 1, split: 1, sell: 3, transfer_out: 3, withdrawal: 4 };

/**
 * Arma las posiciones actuales: parte del corte (si hay) y aplica los
 * movimientos posteriores. Sin corte, reconstruye todo desde los movimientos.
 */
export function buildState(
  snapshot: { asOf: string; holdings: Holding[] } | null,
  transactions: Transaction[],
): PortfolioState {
  const pos = new Map<string, Position>();
  let cash = 0;
  let realized = 0;
  if (snapshot) {
    for (const h of snapshot.holdings) {
      if (h.assetType === "cash") { cash += h.marketValue ?? h.quantity; continue; }
      pos.set(h.symbol, {
        symbol: h.symbol, name: h.name ?? null, assetType: h.assetType, quantity: h.quantity,
        costBasis: h.costBasis ?? null,
        lastKnownPrice: h.price ?? (h.marketValue != null && h.quantity ? h.marketValue / h.quantity : null),
        currency: h.currency ?? null,
      });
    }
  }
  // En un mismo día, primero lo que suma (aportes, compras) y después lo que resta:
  // no se puede vender lo que todavía no entró.
  const after = transactions
    .filter((t) => !snapshot || t.date > snapshot.asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || (DAY_ORDER[a.type] ?? 2) - (DAY_ORDER[b.type] ?? 2));
  for (const t of after) {
    cash += t.amount ?? 0;
    if (t.type === "capital_return" && t.symbol) {
      const cur = pos.get(t.symbol);
      if (cur?.costBasis != null) cur.costBasis -= Math.abs(t.amount ?? 0);
      continue;
    }
    if (!t.symbol || !t.quantity) continue;
    const p = pos.get(t.symbol) ?? {
      symbol: t.symbol, name: null, assetType: "other" as AssetType, quantity: 0, costBasis: 0, lastKnownPrice: t.price ?? null, currency: t.currency ?? null,
    };
    if (t.type === "buy" || t.type === "transfer_in") {
      const cost = t.amount != null ? -t.amount : (t.price ?? 0) * t.quantity + (t.fees ?? 0);
      p.costBasis = (p.costBasis ?? 0) + cost;
      p.quantity += t.quantity;
      if (t.price) p.lastKnownPrice = t.price;
    } else if (t.type === "sell" || t.type === "transfer_out") {
      const avg = p.quantity > EPS && p.costBasis != null ? p.costBasis / p.quantity : 0;
      const sold = Math.min(t.quantity, p.quantity);
      const costOut = avg * sold;
      if (t.type === "sell") realized += (t.amount ?? (t.price ?? 0) * t.quantity - (t.fees ?? 0)) - costOut;
      p.quantity -= sold;
      if (p.costBasis != null) p.costBasis -= costOut;
      if (t.price) p.lastKnownPrice = t.price;
    } else if (t.type === "split") {
      const before = p.quantity;
      p.quantity += t.quantity;
      if (p.lastKnownPrice && p.quantity > EPS) p.lastKnownPrice = (p.lastKnownPrice * before) / p.quantity;
    }
    pos.set(t.symbol, p);
  }
  const positions = [...pos.values()].filter((p) => Math.abs(p.quantity) > 1e-6);
  return { positions, cash, realized, asOf: snapshot?.asOf ?? after.at(-1)?.date ?? null };
}

export interface Quote {
  price: number;
  changePct?: number | null;
  asOf?: string | null;
}

export interface ValuedPosition extends Position {
  price: number | null;
  value: number | null;
  pnl: number | null;
  pnlPct: number | null;
  weight: number | null;
  changePct: number | null;
  /** Cuánto ganó o perdió hoy (según la variación diaria de la cotización). */
  dayChange: number | null;
  priceSource: "live" | "document" | "none";
}

export interface Valuation {
  positions: ValuedPosition[];
  cash: number;
  invested: number;
  total: number;
  cost: number;
  unrealized: number;
  unrealizedPct: number | null;
  realized: number;
  byAssetType: { key: AssetType; value: number; weight: number }[];
  /** Variación de hoy de las posiciones con cotización en vivo (null si no hay). */
  dayChange: number | null;
  dayChangePct: number | null;
}

export function value(state: PortfolioState, quotes: Record<string, Quote | undefined>): Valuation {
  const rows: ValuedPosition[] = state.positions.map((p) => {
    const q = quotes[p.symbol];
    const price = q?.price ?? p.lastKnownPrice;
    const v = price != null ? price * p.quantity : null;
    const pnl = v != null && p.costBasis != null ? v - p.costBasis : null;
    return {
      ...p, price, value: v, pnl,
      pnlPct: pnl != null && p.costBasis ? pnl / p.costBasis : null,
      weight: null,
      changePct: q?.changePct ?? null,
      dayChange: v != null && q?.changePct != null && q.changePct > -1 ? v - v / (1 + q.changePct) : null,
      priceSource: q ? "live" : price != null ? "document" : "none",
    };
  });
  const invested = rows.reduce((s, r) => s + (r.value ?? 0), 0);
  const total = invested + state.cash;
  rows.forEach((r) => { r.weight = r.value != null && total ? r.value / total : null; });
  rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  const cost = rows.reduce((s, r) => s + (r.costBasis ?? 0), 0);
  const withCost = rows.filter((r) => r.pnl != null);
  const unrealized = withCost.reduce((s, r) => s + (r.pnl ?? 0), 0);
  const costWith = withCost.reduce((s, r) => s + (r.costBasis ?? 0), 0);

  const groups = new Map<AssetType, number>();
  rows.forEach((r) => groups.set(r.assetType, (groups.get(r.assetType) ?? 0) + (r.value ?? 0)));
  if (state.cash) groups.set("cash", (groups.get("cash") ?? 0) + state.cash);
  const byAssetType = [...groups].map(([key, v]) => ({ key, value: v, weight: total ? v / total : 0 })).sort((a, b) => b.value - a.value);

  const moved = rows.filter((r) => r.dayChange != null);
  const dayChange = moved.length ? moved.reduce((s, r) => s + r.dayChange!, 0) : null;
  const dayChangePct = dayChange != null && total - dayChange ? dayChange / (total - dayChange) : null;
  return { positions: rows, cash: state.cash, invested, total, cost, unrealized, unrealizedPct: costWith ? unrealized / costWith : null, realized: state.realized, byAssetType, dayChange, dayChangePct };
}

/**
 * Suma a la variación del día el efecto del dólar MEP sobre los pesos en la cuenta: si el MEP
 * sube, los mismos pesos valen menos dólares (y al revés). `cashUsd` son esos pesos en dólares.
 */
export function withCashFx(v: Valuation, cashUsd: number, mepPct: number | null): Valuation {
  if (!cashUsd || mepPct == null || mepPct <= -1) return v;
  const before = cashUsd * (1 + mepPct); // lo que valían ayer, al MEP de ayer
  const fx = cashUsd - before;
  const dayChange = (v.dayChange ?? 0) + fx;
  return { ...v, dayChange, dayChangePct: v.total - dayChange ? dayChange / (v.total - dayChange) : null };
}

/** Aportes netos: lo que entró menos lo que salió de la cuenta. */
export function netContributions(transactions: Transaction[], upTo?: string): number {
  return transactions
    .filter((t) => !upTo || t.date <= upTo)
    .reduce((s, t) => {
      if (t.type === "deposit") return s + Math.abs(t.amount ?? 0);
      if (t.type === "withdrawal") return s - Math.abs(t.amount ?? 0);
      return s;
    }, 0);
}

/**
 * Cuánto valdría la cuenta si cada aporte se hubiera invertido en el índice
 * de referencia el mismo día (y cada retiro se hubiera sacado de ahí).
 * `priceOn` da el cierre del índice en una fecha; devuelve null si falta alguno.
 */
export function benchmarkValue(transactions: Transaction[], priceOn: (date: string) => number | null, priceNow: number | null, upTo?: string): number | null {
  if (priceNow == null) return null;
  let units = 0;
  for (const t of transactions) {
    if (upTo && t.date > upTo) continue;
    if (t.type !== "deposit" && t.type !== "withdrawal") continue;
    const p = priceOn(t.date);
    if (p == null || p <= 0) return null;
    const amt = Math.abs(t.amount ?? 0);
    units += (t.type === "deposit" ? amt : -amt) / p;
  }
  return units * priceNow;
}
