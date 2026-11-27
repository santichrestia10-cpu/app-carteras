/**
 * Monedas: cada documento puede traer montos en varias monedas (ej. pesos y
 * dólares en un broker argentino). La cartera se lleva en una sola moneda base;
 * acá se convierte todo a esa moneda, guardando la moneda original de cada
 * posición y movimiento (en `currency`) y el monto original en la descripción.
 *
 * `rate(moneda, fecha)` devuelve cuántas unidades de esa moneda vale 1 unidad
 * de la moneda base (ej. 1.657,83 pesos por dólar MEP).
 */
import type { CanonicalImport, Holding, Transaction } from "./model";

const ALIASES: [string, RegExp][] = [
  ["USD", /^(usd|u\$s|us\$|u\$d|dolar(es)?|dollar(s)?|dolar mep|mep|usd mep|usd ccl|ccl|cable)$/],
  ["ARS", /^(ars|\$|ar\$|pesos?|peso argentino)$/],
  ["EUR", /^(eur|€|euros?)$/],
  ["BRL", /^(brl|r\$|reales?)$/],
];

/** Normaliza un código de moneda ("U$S", "$", "Pesos"…) a ISO. Devuelve null si no se reconoce. */
export function normCurrency(c: string | null | undefined): string | null {
  if (!c) return null;
  const t = c.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (!t) return null;
  for (const [iso, re] of ALIASES) if (re.test(t)) return iso;
  return /^[a-z]{3}$/.test(t) ? t.toUpperCase() : null;
}

/**
 * Una posición que cotiza en otra moneda (ej. un CEDEAR en pesos) no se puede
 * valuar con la cotización de EE.UU. del mismo ticker: se usa el precio del documento.
 */
export function isLocalListing(currency: string | null | undefined, base: string): boolean {
  const c = normCurrency(currency);
  return c != null && c !== normCurrency(base);
}

export type RateFn = (currency: string, date: string | null) => number | null;

const fmt = (n: number, d = 2) => n.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Monedas distintas de la base que aparecen en el documento. */
export function foreignCurrencies(data: CanonicalImport, base: string): string[] {
  const b = normCurrency(base);
  const def = normCurrency(data.currency);
  const all = [
    ...data.holdings.map((h) => normCurrency(h.currency) ?? def),
    ...data.transactions.map((t) => normCurrency(t.currency) ?? def),
  ];
  return [...new Set(all.filter((c): c is string => c != null && c !== b))];
}

export interface Conversion {
  data: CanonicalImport;
  /** Monedas convertidas con el tipo de cambio usado en la fecha del corte. */
  used: { currency: string; rate: number; date: string | null }[];
  /** Montos que no se pudieron convertir por falta de tipo de cambio. */
  missing: number;
}

/** Convierte todos los montos del documento a la moneda base. */
export function convertImport(data: CanonicalImport, base: string, rate: RateFn): Conversion {
  const b = normCurrency(base) ?? "USD";
  const def = normCurrency(data.currency);
  let missing = 0;
  const used = new Map<string, { currency: string; rate: number; date: string | null }>();

  const holdings: Holding[] = data.holdings.map((h) => {
    const cur = normCurrency(h.currency) ?? def;
    if (!cur || cur === b) return h;
    const r = rate(cur, data.asOf ?? null);
    if (!r) { missing++; return h; }
    if (!used.has(cur)) used.set(cur, { currency: cur, rate: r, date: data.asOf ?? null });
    const d = (v: number | null | undefined) => (v == null ? v : v / r);
    if (h.assetType === "cash") {
      const v = (h.marketValue ?? h.quantity) / r;
      return { ...h, quantity: v, price: 1, marketValue: v, costBasis: v, currency: cur };
    }
    return { ...h, price: d(h.price), marketValue: d(h.marketValue), costBasis: d(h.costBasis), currency: cur };
  });

  const transactions: Transaction[] = data.transactions.map((t) => {
    const cur = normCurrency(t.currency) ?? def;
    if (!cur || cur === b) return t;
    if (t.amount == null && t.price == null && t.fees == null) return { ...t, currency: cur };
    const r = rate(cur, t.date);
    if (!r) { missing++; return t; }
    const d = (v: number | null | undefined) => (v == null ? v : v / r);
    const original = t.amount != null ? `${cur} ${fmt(t.amount)}` : `${cur} ${fmt(t.price ?? 0)} c/u`;
    const note = `${original} · ${fmt(r)} por ${b}`;
    return {
      ...t, amount: d(t.amount), price: d(t.price), fees: d(t.fees), currency: cur,
      description: t.description ? `${t.description} (${note})` : note,
    };
  });

  const cash = data.cash != null && def && def !== b && rate(def, data.asOf ?? null)
    ? data.cash / rate(def, data.asOf ?? null)!
    : data.cash;

  return {
    data: { ...data, currency: b, holdings, transactions, cash: holdings.some((h) => h.assetType === "cash") ? holdings.filter((h) => h.assetType === "cash").reduce((s, h) => s + (h.marketValue ?? h.quantity), 0) : cash },
    used: [...used.values()],
    missing,
  };
}

/** Último valor de una serie en o antes de la fecha (o el primero, si la fecha es anterior). */
export function rateFromSeries(series: { date: string; rate: number }[], date: string | null): number | null {
  if (!series.length) return null;
  if (!date) return series[series.length - 1].rate;
  let lo = 0, hi = series.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found >= 0 ? series[found].rate : series[0].rate;
}
