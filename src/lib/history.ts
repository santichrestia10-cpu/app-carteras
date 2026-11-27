/**
 * Evolución de la cuenta reconstruida desde los movimientos: parte de un corte
 * conocido (cantidades y efectivo) y va hacia atrás deshaciendo cada movimiento.
 * Así se sabe qué había cada semana y se valoriza con el precio de ese día.
 */
import type { Holding, Transaction } from "./model";
import { benchmarkValue, netContributions } from "./portfolio";

export type Series = { date: string; close: number }[];

export interface HistoryPointOut {
  date: string;
  value: number;
  contributions: number | null;
  benchmark: number | null;
  /** Posiciones valorizadas con un precio aproximado (sin cotización ese día). */
  approx: number;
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
  // Último precio de operación conocido por símbolo, para cuando no hay cotización.
  const lastTrade = (sym: string, date: string) => {
    const t = transactions.filter((x) => x.symbol === sym && x.price && x.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (t?.price) return t.price;
    const h = anchor.holdings.find((x) => x.symbol === sym);
    return h?.price ?? (h?.marketValue && h.quantity ? h.marketValue / h.quantity : null);
  };
  const flows = transactions.filter((t) => t.type === "deposit" || t.type === "withdrawal");
  const out: HistoryPointOut[] = [];
  let i = 0;
  for (const date of [...dates].filter((d) => d <= anchor.asOf).sort((a, b) => b.localeCompare(a))) {
    // Deshacer todo lo ocurrido después de `date`.
    while (i < txs.length && txs[i].date > date) {
      const t = txs[i++];
      if (t.date > anchor.asOf) continue;
      cash -= t.amount ?? 0;
      const sign = QTY_SIGN[t.type];
      if (sign && t.symbol && t.quantity) qty.set(t.symbol, (qty.get(t.symbol) ?? 0) - sign * t.quantity);
    }
    let value = cash, approx = 0;
    for (const [sym, q] of qty) {
      if (Math.abs(q) < 1e-6) continue;
      let p = closeOn(prices[sym], date);
      if (p == null) { p = lastTrade(sym, date); approx++; }
      value += q * (p ?? 0);
    }
    const contributions = netContributions(transactions, date) || null;
    const bench = benchmark ? benchmarkValue(flows.filter((t) => t.date <= date), (d) => closeOn(benchmark, d), closeOn(benchmark, date)) : null;
    out.push({ date, value, contributions, benchmark: bench, approx });
  }
  // Antes del primer movimiento la cuenta no existía: se descartan esos puntos.
  const first = transactions.map((t) => t.date).sort()[0];
  return out.reverse().filter((p) => !first || p.date >= first);
}
