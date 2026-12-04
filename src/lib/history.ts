/**
 * Evolución de la cuenta reconstruida desde los movimientos: parte de un corte
 * conocido (cantidades y efectivo) y va hacia atrás deshaciendo cada movimiento.
 * Así se sabe qué había cada semana y se valoriza con el precio de ese día.
 */
import type { Holding, Transaction } from "./model";
import { benchmarkValue } from "./portfolio";

export type Series = { date: string; close: number }[];

export interface HistoryPointOut {
  date: string;
  value: number;
  contributions: number | null;
  benchmark: number | null;
  /** Posiciones valorizadas con un precio aproximado (sin cotización ese día). */
  approx: number;
  cash: number;
  /** Las 3 posiciones de mayor valor ese día. */
  top: { symbol: string; value: number }[];
}

const QTY_SIGN: Partial<Record<Transaction["type"], 1 | -1>> = { buy: 1, transfer_in: 1, split: 1, sell: -1, transfer_out: -1 };

/** Último cierre en o antes de la fecha (hasta 7 días atrás). */
export function closeOn(s: Series | undefined, date: string): number | null {
  if (!s?.length) return null;
  let lo = 0, hi = s.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid].date <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (found < 0) return null;
  return Date.parse(date) - Date.parse(s[found].date) <= 7 * 86400_000 ? s[found].close : null;
}

/** Viernes entre dos fechas (inclusive), más las fechas extra que se pidan. */
export function weeklyDates(from: string, to: string, extra: string[] = []): string[] {
  const out = new Set<string>();
  const d = new Date(from + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7));
  while (d.toISOString().slice(0, 10) <= to) {
    out.add(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 7);
  }
  extra.filter((x) => x >= from && x <= to).forEach((x) => out.add(x));
  out.add(to);
  return [...out].sort();
}

export function reconstruct(
  anchor: { asOf: string; holdings: Holding[] },
  transactions: Transaction[],
  dates: string[],
  prices: Record<string, Series>,
  benchmark: Series | undefined,
): HistoryPointOut[] {
  const txs = [...transactions].sort((a, b) => b.date.localeCompare(a.date)); // de más nuevo a más viejo
  const qty = new Map<string, number>();
  let cash = 0;
  for (const h of anchor.holdings) {
    if (h.assetType === "cash") cash += h.marketValue ?? h.quantity;
    else qty.set(h.symbol, (qty.get(h.symbol) ?? 0) + h.quantity);
  }
  // Índices por símbolo, armados una sola vez (antes se recorrían todos los movimientos en
  // cada consulta: con miles de movimientos, la cuenta tardaba casi un segundo).
  const bySymbol = new Map<string, Transaction[]>();
  for (const t of [...transactions].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!t.symbol) continue;
    const list = bySymbol.get(t.symbol);
    if (list) list.push(t); else bySymbol.set(t.symbol, [t]);
  }
  const priced = new Map([...bySymbol].map(([sym, list]) => [sym, list.filter((x) => x.price)]));
  const holdingPrice = new Map(anchor.holdings.map((h) => [h.symbol, h.price ?? (h.marketValue && h.quantity ? h.marketValue / h.quantity : null)]));
  // Último precio de operación conocido por símbolo, para cuando no hay cotización.
  const lastTrade = (sym: string, date: string) => {
    const list = priced.get(sym) ?? [];
    let lo = 0, hi = list.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].date <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const t = found >= 0 ? list[found] : null;
    if (t?.price) return t.price / splitFactorAfter(sym, t.date);
    return holdingPrice.get(sym) ?? null;
  };
  // Factor de los splits ocurridos después de una fecha (para pasar a "acciones de hoy").
  const memo = new Map<string, number>();
  const splitFactorAfter = (sym: string, date: string) => {
    const list = bySymbol.get(sym) ?? [];
    if (!list.some((x) => x.type === "split")) return 1;
    const key = `${sym}|${date}`;
    const known = memo.get(key);
    if (known != null) return known;
    let f = 1;
    const splits = list.filter((x) => x.type === "split" && x.date > date && x.quantity);
    let shares = list.filter((x) => x.date <= (splits[0]?.date ?? date) && QTY_SIGN[x.type] && x.type !== "split")
      .reduce((s, x) => s + QTY_SIGN[x.type]! * (x.quantity ?? 0), 0);
    for (const sp of splits) {
      if (shares > 0) { const k = (shares + sp.quantity!) / shares; f *= k; shares *= k; }
    }
    memo.set(key, f);
    return f;
  };
  const flows = transactions.filter((t) => t.type === "deposit" || t.type === "withdrawal").sort((a, b) => a.date.localeCompare(b.date));
  // Aportes acumulados hasta cada fecha (búsqueda binaria sobre la suma acumulada).
  const cum: number[] = [];
  flows.forEach((t, k) => cum.push((cum[k - 1] ?? 0) + (t.type === "deposit" ? 1 : -1) * Math.abs(t.amount ?? 0)));
  const flowsUpTo = (date: string) => {
    let lo = 0, hi = flows.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (flows[mid].date <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  };
  const contributionsUpTo = (date: string) => { const k = flowsUpTo(date); return k < 0 ? 0 : cum[k]; };
  const out: HistoryPointOut[] = [];
  let i = 0;
  for (const date of [...dates].filter((d) => d <= anchor.asOf).sort((a, b) => b.localeCompare(a))) {
    // Deshacer todo lo ocurrido después de `date`.
    while (i < txs.length && txs[i].date > date) {
      const t = txs[i++];
      if (t.date > anchor.asOf) continue;
      cash -= t.amount ?? 0;
      // Los precios históricos del proveedor vienen ajustados por splits, así que las
      // cantidades se mantienen en "acciones de hoy": un split no se deshace, y lo
      // comprado antes del split se cuenta multiplicado por su factor.
      if (t.type === "split") continue;
      const sign = QTY_SIGN[t.type];
      if (sign && t.symbol && t.quantity) qty.set(t.symbol, (qty.get(t.symbol) ?? 0) - sign * t.quantity * splitFactorAfter(t.symbol, t.date));
    }
    let value = cash, approx = 0;
    const vals: { symbol: string; value: number }[] = [];
    for (const [sym, q] of qty) {
      if (Math.abs(q) < 1e-6) continue;
      let p = closeOn(prices[sym], date);
      if (p == null) { p = lastTrade(sym, date); approx++; }
      value += q * (p ?? 0);
      vals.push({ symbol: sym, value: q * (p ?? 0) });
    }
    const contributions = contributionsUpTo(date) || null;
    const bench = benchmark ? benchmarkValue(flows.slice(0, flowsUpTo(date) + 1), (d) => closeOn(benchmark, d), closeOn(benchmark, date)) : null;
    out.push({ date, value, contributions, benchmark: bench, approx, cash, top: vals.sort((a, b) => b.value - a.value).slice(0, 3) });
  }
  // Antes del primer movimiento la cuenta no existía: se descartan esos puntos.
  const first = transactions.map((t) => t.date).sort()[0];
  const pts = out.reverse().filter((p) => !first || p.date >= first);

  // Ingresos que el broker no lista (ej. intereses del money market reinvertidos):
  // al inicio, sin posiciones, el valor debería ser igual a lo aportado. La
  // diferencia se reparte en el tiempo, como un interés que se va devengando.
  const p0 = pts[0];
  if (p0 && p0.contributions && p0.approx === 0) {
    const firstBuy = transactions.filter((t) => t.type === "buy").map((t) => t.date).sort()[0];
    const onlyCash = !firstBuy || p0.date < firstBuy;
    const gap = p0.value - p0.contributions;
    if (onlyCash && Math.abs(gap) < 0.05 * p0.value) {
      const t0 = Date.parse(p0.date), t1 = Date.parse(anchor.asOf);
      for (const p of pts) {
        const adj = gap * (1 - (Date.parse(p.date) - t0) / Math.max(1, t1 - t0));
        p.value -= adj;
        p.cash -= adj;
      }
    }
  }
  return pts;
}

export interface PositionPoint { date: string; value: number; price: number; quantity: number }

/**
 * Evolución de una sola posición: cantidad que había cada día (deshaciendo sus
 * compras y ventas desde hoy hacia atrás) por el precio de cierre de ese día.
 * Las cantidades quedan en "acciones de hoy" porque los precios vienen
 * ajustados por splits.
 */
export function positionHistory(
  currentQty: number,
  txs: Transaction[],
  dates: string[],
  series: Series | undefined,
  fallbackPrice: number | null,
): PositionPoint[] {
  const own = txs.filter((t) => QTY_SIGN[t.type]).sort((a, b) => b.date.localeCompare(a.date));
  const splitFactorAfter = (date: string) => {
    let f = 1;
    const splits = own.filter((x) => x.type === "split" && x.date > date && x.quantity).sort((a, b) => a.date.localeCompare(b.date));
    let shares = own.filter((x) => x.date <= (splits[0]?.date ?? date) && x.type !== "split").reduce((s, x) => s + QTY_SIGN[x.type]! * (x.quantity ?? 0), 0);
    for (const sp of splits) if (shares > 0) { const k = (shares + sp.quantity!) / shares; f *= k; shares *= k; }
    return f;
  };
  let qty = currentQty;
  let i = 0;
  let lastPrice = fallbackPrice;
  const out: PositionPoint[] = [];
  for (const date of [...new Set(dates)].sort((a, b) => b.localeCompare(a))) {
    while (i < own.length && own[i].date > date) {
      const t = own[i++];
      if (t.type === "split" || !t.quantity) continue;
      qty -= QTY_SIGN[t.type]! * t.quantity * splitFactorAfter(t.date);
    }
    const p = closeOn(series, date) ?? lastPrice;
    if (p == null) continue;
    lastPrice = p;
    out.push({ date, value: Math.max(0, qty) * p, price: p, quantity: Math.max(0, qty) });
  }
  out.reverse();
  // Antes de la primera compra no había posición: se deja un solo punto en cero.
  const first = out.findIndex((p) => p.quantity > 1e-9);
  return first > 0 ? out.slice(first - 1) : out;
}
