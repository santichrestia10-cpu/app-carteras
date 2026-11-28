/**
 * Cómo se ordena el resumen ejecutivo, igual en la pantalla y en el PDF:
 * el número grande, el gráfico de composición, pocas cifras y las posiciones.
 */
import { money, moneySigned, pct } from "./format";
import type { SummaryFacts } from "./summary";

/** Colores del gráfico (los mismos de la app, en valores fijos para poder usarlos en el PDF). */
const COLORS: Record<string, string> = {
  stock: "#1e40af", cash: "#9ca3af", preferred: "#6b8ae6", crypto: "#d97706", etf: "#0f766e", bond: "#7c3aed", fund: "#be185d", option: "#4b5563", other: "#4b5563",
};
const OTHERS = "#cbd0d8";
/** Los mismos colores como variables de la app: en pantalla cambian con el modo claro u oscuro. */
const TONES: Record<string, string> = {
  stock: "var(--c1)", cash: "var(--c2)", preferred: "var(--c3)", crypto: "var(--c4)", etf: "var(--c5)", bond: "var(--c6)", fund: "var(--c7)", option: "var(--c8)", other: "var(--c8)",
};
const OTHERS_TONE = "var(--c9)";

/** `color` es el valor fijo (PDF); `tone`, la variable de la app (pantalla). */
export interface Slice { label: string; weight: number; value: number; color: string; tone: string }

/** Tramos del gráfico: los que pesan menos de 2% se juntan en "Otros" para que se lea. */
export function slices(f: SummaryFacts): Slice[] {
  const big = f.composition.filter((g) => g.weight >= 0.02);
  const small = f.composition.filter((g) => g.weight < 0.02 && g.weight > 0);
  const out: Slice[] = big.map((g) => ({ label: g.label, weight: g.weight, value: g.value, color: COLORS[g.key] ?? OTHERS, tone: TONES[g.key] ?? OTHERS_TONE }));
  if (small.length === 1) out.push({ label: small[0].label, weight: small[0].weight, value: small[0].value, color: COLORS[small[0].key] ?? OTHERS, tone: TONES[small[0].key] ?? OTHERS_TONE });
  else if (small.length) out.push({ label: "Otros", weight: small.reduce((s, g) => s + g.weight, 0), value: small.reduce((s, g) => s + g.value, 0), color: OTHERS, tone: OTHERS_TONE });
  return out;
}

export interface Figure { k: string; v: string; sub?: string; n?: number | null }

/** Las cifras que acompañan al valor total, de la más importante a la menos. */
export function figures(f: SummaryFacts): Figure[] {
  const c = f.currency;
  return [
    ...(f.net != null ? [{ k: "Resultado vs aportes", v: moneySigned(f.net, c), sub: f.netPct != null ? pct(f.netPct) : `sobre ${money(f.contributions, c)}`, n: f.net }] : []),
    ...(f.unrealized != null ? [{ k: "Resultado no realizado", v: moneySigned(f.unrealized, c), sub: f.unrealizedPct != null ? `${pct(f.unrealizedPct)} sobre costo` : undefined, n: f.unrealized }] : []),
    { k: "Liquidez", v: money(f.cash, c), sub: `${pct(f.cashPct, false)} del total` },
    ...(f.income ? [{ k: `Dividendos e intereses ${f.generatedAt.slice(0, 4)}`, v: money(f.income, c), sub: f.taxes ? `impuestos ${money(Math.abs(f.taxes), c)}` : undefined }] : []),
    ...(f.benchmark ? [{ k: `Contra ${f.benchmark.symbol}`, v: moneySigned(f.benchmark.diff, c), sub: "con los mismos aportes", n: f.benchmark.diff }] : []),
  ];
}

/** Variación del día, lista para mostrar al lado del valor total. */
export const today = (f: SummaryFacts) => (f.dayChange != null ? `${moneySigned(f.dayChange, f.currency)} (${pct(f.dayChangePct)}) hoy` : null);
