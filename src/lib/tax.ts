/**
 * Impuesto a las Ganancias estimado sobre lo realizado, para una persona humana residente en
 * Argentina (régimen cedular de renta financiera). Es una ESTIMACIÓN para conversar con el
 * contador, no una liquidación: las alícuotas y exenciones están en una tabla (RULES) para
 * actualizarlas cuando cambie la ley, y cada clase de activo lleva su nota.
 *
 * Fuentes (diciembre 2026): Ley 27.430 y modificatorias; notas de iProfesional, iProUP y El
 * Cronista sobre el tratamiento de acciones, CEDEAR, bonos, FCI y cripto para personas humanas.
 */
import type { AssetType } from "./model";
import type { ClosedPosition, OpenRealized, Sale } from "./closed";

export const TAX_PROFILES = ["persona_ar", "empresa", "none"] as const;
export type TaxProfile = (typeof TAX_PROFILES)[number];
export const TAX_PROFILE_LABEL: Record<TaxProfile, string> = {
  persona_ar: "Persona humana en Argentina",
  empresa: "Sociedad o empresa",
  none: "No calcular impuestos",
};

export type TaxClass = "ar_stock" | "cedear" | "ar_bond" | "on" | "ar_fund" | "foreign_stock" | "foreign_fund" | "crypto" | "other";

export interface TaxRule {
  label: string;
  /** Alícuota sobre el resultado de la venta (null: exento o depende). */
  rate: number | null;
  status: "gravado" | "exento" | "consultar";
  note: string;
  /** Las pérdidas solo compensan ganancias de la misma fuente. */
  source: "argentina" | "extranjera";
}

/** Reglas vigentes. Actualizar acá cuando cambie la ley (por ejemplo, si se grava la venta de CEDEAR). */
export const RULES: Record<TaxClass, TaxRule> = {
  ar_stock: { label: "Acciones argentinas con cotización", rate: null, status: "exento", source: "argentina", note: "La ganancia por la venta está exenta para personas humanas." },
  cedear: { label: "CEDEAR", rate: null, status: "exento", source: "extranjera", note: "La venta de CEDEAR en bolsas del país está exenta. Hay un proyecto de ley para gravarla al 15 %: revisar con el contador si se aprueba." },
  ar_bond: { label: "Títulos públicos argentinos", rate: null, status: "exento", source: "argentina", note: "Bonos y letras del Estado: resultado de venta e intereses exentos." },
  on: { label: "Obligaciones negociables", rate: null, status: "exento", source: "argentina", note: "ON con oferta pública: el resultado de la venta está exento." },
  ar_fund: { label: "Fondos comunes de inversión del país", rate: null, status: "consultar", source: "argentina", note: "Depende de en qué invierte el fondo: si es en activos exentos, el rescate está exento; si no, paga 5 % (en pesos) o 15 % (en dólares)." },
  foreign_stock: { label: "Acciones y ETF del exterior", rate: 0.15, status: "gravado", source: "extranjera", note: "Ganancia de fuente extranjera: 15 % sobre el resultado en moneda dura, sin mínimo no imponible. Los dividendos van a la escala general (hasta 35 %)." },
  foreign_fund: { label: "Fondos del exterior", rate: 0.15, status: "gravado", source: "extranjera", note: "El resultado de la venta tributa 15 %; el rendimiento va a la escala general." },
  crypto: { label: "Criptomonedas", rate: 0.15, status: "gravado", source: "argentina", note: "15 % sobre la diferencia entre el precio de venta y el de compra. Los rendimientos (staking, Earn) se declaran como renta." },
  other: { label: "Otros activos", rate: null, status: "consultar", source: "argentina", note: "No se pudo clasificar: revisar con el contador." },
};

/** Patrones de símbolos argentinos (BYMA). */
const AR_BOND = /^(AL|GD|AE|TX|TZ|T[0-9]|TV|TO|BA|BB|BD|DI|PA|CO|AA|S[0-9]{2}|X[0-9]{2}|LE|BPO|BPY|BPJ|BPA|BPB|BPC|BPD)[A-Z0-9]{0,5}$/;
const AR_STOCK = new Set(["YPFD", "GGAL", "PAMP", "TXAR", "ALUA", "BMA", "BBAR", "SUPV", "CEPU", "COME", "CRES", "EDN", "LOMA", "MIRG", "TECO2", "TGNO4", "TGSU2", "TRAN", "VALO", "BYMA", "CVH", "IRSA", "AGRO", "AUSO", "BHIP", "BOLT", "CADO", "CAPX", "CARC", "CECO2", "CELU", "CGPA2", "CTIO", "DGCU2", "DOME", "DYCA", "FERR", "FIPL", "GARO", "GBAN", "GCLA", "GRIM", "HARG", "HAVA", "INTR", "INVJ", "LEDE", "LONG", "METR", "MOLA", "MOLI", "MORI", "OEST", "PATA", "RICH", "RIGO", "ROSE", "SAMI", "SEMI", "VIST", "MELI"]);

export interface TaxContext {
  /** Moneda de la cartera. */
  baseCurrency: string;
  /** Plataforma de la cartera (para reconocer exchanges de cripto). */
  platform: string | null;
}

/** Clasifica un activo para el impuesto. `currency` es la de cotización del activo (ARS = cotiza en el país). */
export function classify(symbol: string, assetType: AssetType, currency: string | null, ctx: TaxContext): TaxClass {
  const s = symbol.toUpperCase();
  const local = (currency ?? "").toUpperCase() === "ARS" || /mercado pago|inviu|bull market|iol|balanz|cocos|ppi|allaria|banco|brubank|uala|naranja/i.test(ctx.platform ?? "");
  if (assetType === "crypto" || /binance|cripto|crypto|ripio|buenbit|belo|bybit|okx|kraken|coinbase|bitso|lemon/i.test(ctx.platform ?? "")) return "crypto";
  if (assetType === "bond") return local ? (AR_BOND.test(s) ? "ar_bond" : "on") : "foreign_fund";
  if (assetType === "fund") return local ? "ar_fund" : "foreign_fund";
  if (assetType === "etf") return local ? "cedear" : "foreign_stock";
  if (assetType === "stock" || assetType === "preferred") {
    if (!local) return "foreign_stock";
    if (AR_STOCK.has(s)) return "ar_stock";
    if (AR_BOND.test(s)) return "ar_bond";
    return "cedear";
  }
  if (local && AR_BOND.test(s)) return "ar_bond";
  if (local && AR_STOCK.has(s)) return "ar_stock";
  // Sin tipo conocido pero cotiza en el país con un ticker de EE.UU.: casi seguro un CEDEAR.
  if (local && /^[A-Z]{1,5}$/.test(s)) return "cedear";
  if (!local && /^[A-Z]{1,5}$/.test(s) && ctx.platform) return "foreign_stock";
  return "other";
}

export interface TaxLine {
  cls: TaxClass;
  rule: TaxRule;
  sales: number;
  gains: number;
  losses: number;
  net: number;
  /** Impuesto estimado (0 si exento; null si hay que consultar). */
  tax: number | null;
  symbols: string[];
}

export interface TaxEstimate {
  year: number;
  profile: TaxProfile;
  lines: TaxLine[];
  /** Total estimado de las clases gravadas con alícuota fija. */
  total: number;
  /** Resultado neto de las ventas gravadas, por fuente, cuando es negativo: quebranto a arrastrar. */
  carryover: { source: TaxRule["source"]; amount: number }[];
  /** Ventas que no entraron por no tener costo conocido. */
  unknown: number;
  /** Dividendos e intereses cobrados en el año (informativo). */
  income: number;
}

export interface SaleForTax {
  symbol: string;
  date: string;
  result: number | null;
  cls: TaxClass;
}

/** Todas las ventas con resultado, de posiciones cerradas y de ventas parciales, clasificadas. */
export function salesForTax(closed: ClosedPosition[], openRealized: OpenRealized[], meta: (symbol: string) => { assetType: AssetType; currency: string | null }, ctx: TaxContext): SaleForTax[] {
  const out: SaleForTax[] = [];
  const push = (symbol: string, s: Sale, assetType: AssetType, currency: string | null) =>
    out.push({ symbol, date: s.date, result: s.result, cls: classify(symbol, assetType, currency, ctx) });
  for (const c of closed) for (const s of c.sales) push(c.symbol, s, c.assetType, meta(c.symbol).currency);
  for (const o of openRealized) { const m = meta(o.symbol); for (const s of o.sales) push(o.symbol, s, m.assetType, m.currency); }
  return out;
}

export function estimateTax(sales: SaleForTax[], year: number, profile: TaxProfile, income = 0): TaxEstimate {
  const ofYear = sales.filter((s) => s.date.startsWith(String(year)));
  const byClass = new Map<TaxClass, TaxLine>();
  let unknown = 0;
  for (const s of ofYear) {
    if (s.result == null) { unknown++; continue; }
    const line = byClass.get(s.cls) ?? { cls: s.cls, rule: RULES[s.cls], sales: 0, gains: 0, losses: 0, net: 0, tax: null, symbols: [] };
    line.sales++;
    if (s.result >= 0) line.gains += s.result; else line.losses += s.result;
    line.net += s.result;
    if (!line.symbols.includes(s.symbol)) line.symbols.push(s.symbol);
    byClass.set(s.cls, line);
  }
  // Dentro de cada fuente, las pérdidas de una clase gravada compensan ganancias de otra clase gravada.
  const taxable = [...byClass.values()].filter((l) => l.rule.status === "gravado" && l.rule.rate != null);
  const carryover: TaxEstimate["carryover"] = [];
  for (const source of ["argentina", "extranjera"] as const) {
    const group = taxable.filter((l) => l.rule.source === source);
    const net = group.reduce((a, l) => a + l.net, 0);
    if (net < 0) carryover.push({ source, amount: net });
    const gains = group.filter((l) => l.net > 0);
    const totalGain = gains.reduce((a, l) => a + l.net, 0);
    for (const l of group) {
      // La base gravada del grupo se reparte entre las clases con ganancia, en proporción.
      l.tax = l.net > 0 && totalGain > 0 ? Math.max(0, net) * (l.net / totalGain) * l.rule.rate! : 0;
    }
  }
  for (const l of byClass.values()) if (l.rule.status === "exento") l.tax = 0;
  const lines = [...byClass.values()].sort((a, b) => (b.tax ?? 0) - (a.tax ?? 0) || Math.abs(b.net) - Math.abs(a.net));
  const total = profile === "persona_ar" ? lines.reduce((a, l) => a + (l.tax ?? 0), 0) : 0;
  return { year, profile, lines, total, carryover, unknown, income };
}

export interface LossCandidate { symbol: string; pnl: number; cls: TaxClass }
export interface HarvestIdea { symbol: string; pnl: number; offsets: number; saves: number }

/**
 * Posiciones abiertas con pérdida que, vendidas este año, descontarían de la ganancia gravada
 * de la misma fuente. Solo tiene sentido si hay ganancia gravada que compensar.
 */
export function harvestIdeas(e: TaxEstimate, candidates: LossCandidate[]): HarvestIdea[] {
  if (e.profile !== "persona_ar") return [];
  const out: HarvestIdea[] = [];
  for (const source of ["argentina", "extranjera"] as const) {
    let remaining = e.lines.filter((l) => l.rule.source === source && l.rule.status === "gravado").reduce((a, l) => a + l.net, 0);
    if (remaining <= 0) continue;
    const list = candidates.filter((c) => c.pnl < 0 && RULES[c.cls].source === source && RULES[c.cls].status === "gravado").sort((a, b) => a.pnl - b.pnl);
    for (const c of list) {
      if (remaining <= 0) break;
      const offsets = Math.min(-c.pnl, remaining);
      remaining -= offsets;
      out.push({ symbol: c.symbol, pnl: c.pnl, offsets, saves: offsets * (RULES[c.cls].rate ?? 0) });
    }
  }
  return out.sort((a, b) => b.saves - a.saves);
}
