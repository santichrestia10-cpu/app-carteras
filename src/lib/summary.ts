/**
 * Resumen ejecutivo: las cifras salen de los datos de la cartera (nunca de la IA) y
 * la IA solo redacta la lectura: un titular, lo importante y qué conviene revisar.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { PortfolioView } from "./data";
import { date, money, moneySigned, pct } from "./format";
import { ASSET_TYPE_LABEL } from "./model";

export interface SummaryFacts {
  /** "Patrimonio total" o el nombre de la cartera. */
  scope: string;
  all: boolean;
  currency: string;
  generatedAt: string;
  total: number;
  dayChange: number | null;
  dayChangePct: number | null;
  contributions: number | null;
  net: number | null;
  netPct: number | null;
  unrealized: number | null;
  unrealizedPct: number | null;
  cash: number;
  cashPct: number;
  income: number;
  taxes: number;
  benchmark: { symbol: string; diff: number } | null;
  composition: { key: string; label: string; value: number; weight: number }[];
  top: { symbol: string; portfolio: string | null; value: number; weight: number; pnlPct: number | null; dayPct: number | null }[];
  positions: number;
  portfolios: { name: string; platform: string | null; total: number; weight: number; lastCut: string | null; daysSinceDocument: number | null }[];
  /** Carteras que no entraron por estar en otra moneda. */
  excluded: string[];
}

/** Un punto del resumen: un título de pocas palabras y una oración que lo explica. */
export interface SummaryPoint {
  title: string;
  text: string;
}

export interface SummaryText {
  headline: string;
  highlights: SummaryPoint[];
  watch: SummaryPoint[];
}

const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);

/** Junta las cifras de una o varias carteras. Con varias monedas, toma la de mayor valor. */
export function buildFacts(views: PortfolioView[], all: boolean, today = new Date().toISOString().slice(0, 10)): SummaryFacts | null {
  const withData = views.filter((v) => v.valuation.total > 0);
  if (!withData.length) return null;
  const byCur = new Map<string, number>();
  withData.forEach((v) => byCur.set(v.portfolio.base_currency, (byCur.get(v.portfolio.base_currency) ?? 0) + v.valuation.total));
  const currency = [...byCur].sort((a, b) => b[1] - a[1])[0][0];
  const used = withData.filter((v) => v.portfolio.base_currency === currency);
  const total = sum(used.map((v) => v.valuation.total));
  const year = today.slice(0, 4);

  const moved = used.filter((v) => v.valuation.dayChange != null);
  const dayChange = moved.length ? sum(moved.map((v) => v.valuation.dayChange)) : null;
  const dayBase = sum(moved.map((v) => v.valuation.total - (v.valuation.dayChange ?? 0)));
  const withFlows = used.filter((v) => v.net != null);
  const contributions = withFlows.length ? sum(withFlows.map((v) => v.contributions)) : null;
  const net = withFlows.length ? sum(withFlows.map((v) => v.net)) : null;
  const cost = sum(used.flatMap((v) => v.valuation.positions.filter((p) => p.pnl != null).map((p) => p.costBasis)));
  const unrealized = used.some((v) => v.valuation.positions.some((p) => p.pnl != null)) ? sum(used.map((v) => v.valuation.unrealized)) : null;
  const cash = sum(used.map((v) => v.valuation.cash));
  const inYear = (types: string[]) => sum(used.flatMap((v) => v.transactions.filter((t) => t.date.startsWith(year) && types.includes(t.type)).map((t) => t.amount)));
  const bench = used.filter((v) => v.benchmark.diff != null);

  const groups = new Map<string, number>();
  used.forEach((v) => v.valuation.byAssetType.forEach((g) => groups.set(g.key, (groups.get(g.key) ?? 0) + g.value)));
  const composition = [...groups].map(([k, value]) => ({ key: k, label: ASSET_TYPE_LABEL[k as keyof typeof ASSET_TYPE_LABEL] ?? k, value, weight: total ? value / total : 0 })).sort((a, b) => b.value - a.value);

  const all_positions = used.flatMap((v) => v.valuation.positions.filter((p) => p.value != null && p.value > 0).map((p) => ({
    symbol: p.symbol, portfolio: used.length > 1 ? v.portfolio.name : null, value: p.value!, weight: total ? p.value! / total : 0, pnlPct: p.pnlPct, dayPct: p.changePct,
  }))).sort((a, b) => b.value - a.value);

  return {
    scope: all ? "Patrimonio total" : used[0].portfolio.name,
    all, currency, generatedAt: today, total,
    dayChange, dayChangePct: dayChange != null && dayBase ? dayChange / dayBase : null,
    contributions, net, netPct: net != null && contributions != null && contributions > 0 ? net / contributions : null,
    unrealized, unrealizedPct: unrealized != null && cost > 0 ? unrealized / cost : null,
    cash, cashPct: total ? cash / total : 0,
    income: inYear(["dividend", "interest"]), taxes: inYear(["tax"]),
    benchmark: bench.length === 1 && used.length === 1 ? { symbol: bench[0].benchmark.symbol, diff: bench[0].benchmark.diff! } : null,
    composition, top: all_positions.slice(0, 5), positions: all_positions.length,
    portfolios: used.map((v) => ({ name: v.portfolio.name, platform: v.portfolio.platform, total: v.valuation.total, weight: total ? v.valuation.total / total : 0, lastCut: v.lastSnapshot?.as_of ?? null, daysSinceDocument: v.daysSinceDocument }))
      .sort((a, b) => b.total - a.total),
    excluded: withData.filter((v) => v.portfolio.base_currency !== currency).map((v) => `${v.portfolio.name} (${v.portfolio.base_currency})`),
  };
}

/** Las cifras en texto, ya con el formato en que se muestran (la IA las copia tal cual). */
export function factsText(f: SummaryFacts): string {
  const c = f.currency;
  const lines = [
    `Alcance: ${f.scope}${f.all ? ` (${f.portfolios.length} carteras)` : ""}. Fecha: ${date(f.generatedAt)}. Moneda: ${c}.`,
    `Valor total: ${money(f.total, c)}.`,
    f.dayChange != null ? `Variación de hoy: ${moneySigned(f.dayChange, c)} (${pct(f.dayChangePct)}).` : "Variación de hoy: sin dato.",
    f.net != null ? `Aportes netos: ${money(f.contributions, c)}. Resultado contra aportes: ${moneySigned(f.net, c)}${f.netPct != null ? ` (${pct(f.netPct)})` : " (sin porcentaje: se retiró más de lo aportado)"}.` : "Aportes: no cargados.",
    f.unrealized != null ? `Ganancia o pérdida no realizada: ${moneySigned(f.unrealized, c)}${f.unrealizedPct != null ? ` (${pct(f.unrealizedPct)} sobre costo)` : ""}.` : "Costos: no cargados.",
    `Liquidez: ${money(f.cash, c)} (${pct(f.cashPct, false)} del total).`,
    `Dividendos e intereses del año: ${money(f.income, c)}. Impuestos y retenciones del año: ${money(Math.abs(f.taxes), c)}.`,
    f.benchmark ? `Contra el índice ${f.benchmark.symbol} con los mismos aportes: ${moneySigned(f.benchmark.diff, c)}.` : "",
    `Composición: ${f.composition.map((g) => `${g.label} ${pct(g.weight, false)}`).join(", ")}.`,
    `Posiciones: ${f.positions}. Las más grandes: ${f.top.map((p) => `${p.symbol} ${pct(p.weight, false)} del total (${money(p.value, c)}${p.pnlPct != null ? `, resultado ${pct(p.pnlPct)}` : ""}${p.dayPct != null ? `, hoy ${pct(p.dayPct)}` : ""})`).join("; ")}.`,
    f.top.length ? `Concentración: la mayor posición pesa ${pct(f.top[0].weight, false)}; las tres mayores, ${pct(sum(f.top.slice(0, 3).map((p) => p.weight)), false)}.` : "",
    ...(f.all ? [`Carteras: ${f.portfolios.map((p) => `${p.name} ${money(p.total, c)} (${pct(p.weight, false)})`).join("; ")}.`] : []),
    `Fecha de los datos: ${f.portfolios.map((p) => `${p.name}, último corte ${p.lastCut ? date(p.lastCut) : "sin corte"}`).join("; ")}.`,
    f.excluded.length ? `No incluidas por estar en otra moneda: ${f.excluded.join(", ")}.` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";

const POINT = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string", description: "De 2 a 4 palabras, sin cifras." },
    text: { type: "string", description: "Una oración corta que lo explica." },
  },
  required: ["title", "text"],
} as const;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    headline: { type: "string", description: "Una sola oración con lo más importante del momento." },
    highlights: { type: "array", items: POINT, description: "3 puntos (4 como máximo)." },
    watch: { type: "array", items: POINT, description: "Hasta 2 puntos para revisar. Vacío si no hay nada relevante." },
  },
  required: ["headline", "highlights", "watch"],
} as const;

const INSTRUCTIONS = `Sos analista de un family office y escribís el resumen ejecutivo de una cartera de inversiones
para su dueño. Te paso las cifras ya calculadas. El lector ve al lado las cifras clave y un gráfico de la composición:
tu texto no las repite, las explica.

Reglas:
- Español rioplatense neutro, claro y directo. Oraciones simples, sin metáforas, sin jerga y sin adjetivos de relleno.
- Usá solo las cifras que te doy y copialas exactamente como figuran (mismo formato). No calcules ni estimes cifras nuevas.
- Es un resumen ejecutivo: corto y preciso. Elegí lo que más importa y dejá afuera lo demás.
- "headline": una oración (hasta 20 palabras) con la idea principal: cómo viene la cartera. Como mucho dos cifras.
- "highlights": 3 puntos (4 como máximo). Cada uno con "title" de 2 a 4 palabras, sin cifras (ej. "Qué movió el día",
  "Dónde está concentrada", "Ingresos del año") y "text" de una sola oración (hasta 18 palabras) con una o dos cifras.
  Cada punto, una idea distinta: qué explica el resultado, qué movió el día, dónde está concentrada la plata, ingresos.
- "watch": hasta 2 puntos con el mismo formato sobre cosas a revisar que surjan de los datos: concentración alta en una
  posición o cartera, mucha o muy poca liquidez, una cartera con el último corte de hace más de 30 días, costos o
  aportes sin cargar. Si no hay nada relevante, dejalo vacío.
- No recomiendes comprar, vender ni rebalancear, y no hagas pronósticos: describí hechos y señalá qué mirar.
- Si un dato falta ("sin dato", "no cargados"), no lo inventes: omitilo o mencionalo en "watch".
- Antes de responder, releé cada oración: tiene que entenderse sola y a la primera.`;

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function sanitizeSummary(raw: unknown): SummaryText | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown, n: number): SummaryPoint[] => (Array.isArray(v) ? v : []).map((x) => {
    // Acepta también un texto suelto, por si la IA no arma el par título + texto.
    if (typeof x === "string") return { title: "", text: clean(x, 260) };
    const o = (x ?? {}) as Record<string, unknown>;
    return { title: clean(o.title, 48).replace(/[.:]$/, ""), text: clean(o.text, 260) };
  }).filter((x) => x.text).slice(0, n);
  const headline = clean(r.headline, 260);
  const highlights = list(r.highlights, 4);
  if (!headline || !highlights.length) return null;
  return { headline, highlights, watch: list(r.watch, 2) };
}

/** Pide la redacción a la IA. Devuelve null si no hay clave o si falla: el resumen se muestra igual, solo con cifras. */
export async function writeSummary(facts: SummaryFacts): Promise<SummaryText | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 2, timeout: 45_000 });
  const content = `${INSTRUCTIONS}\n\nCifras:\n${factsText(facts)}`;
  const parse = (res: Anthropic.Message) => {
    const text = res.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("");
    const a = text.indexOf("{"), b = text.lastIndexOf("}");
    return a >= 0 && b > a ? sanitizeSummary(JSON.parse(text.slice(a, b + 1))) : null;
  };
  try {
    const res = await client.messages.create({ model: MODEL, max_tokens: 1200, output_config: { format: { type: "json_schema", schema: SCHEMA } }, messages: [{ role: "user", content }] });
    return parse(res);
  } catch (e) {
    // Si el modelo no acepta el formato estructurado, se pide JSON plano una vez.
    if ((e as { status?: number }).status !== 400) return null;
    try {
      const res = await client.messages.create({ model: MODEL, max_tokens: 1200, messages: [{ role: "user", content: `${content}\n\nRespondé SOLO con un objeto JSON con las claves "headline" (texto), "highlights" y "watch" (listas de objetos con "title" y "text").` }] });
      return parse(res);
    } catch {
      return null;
    }
  }
}
