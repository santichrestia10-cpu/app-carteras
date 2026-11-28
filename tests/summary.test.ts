import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PortfolioView } from "../src/lib/data";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));

import { buildFacts, factsText, sanitizeSummary, writeSummary } from "../src/lib/summary";
import { plain } from "../src/lib/summaryPdf";
import { figures, slices } from "../src/lib/summaryView";

type Pos = { symbol: string; value: number; costBasis: number | null; changePct?: number | null };
const view = (name: string, currency: string, positions: Pos[], cash: number, over: Partial<PortfolioView> = {}): PortfolioView => {
  const invested = positions.reduce((s, p) => s + p.value, 0);
  const total = invested + cash;
  const rows = positions.map((p) => ({
    symbol: p.symbol, name: null, assetType: "stock" as const, quantity: 1, costBasis: p.costBasis, lastKnownPrice: p.value, currency,
    price: p.value, value: p.value, pnl: p.costBasis != null ? p.value - p.costBasis : null, pnlPct: p.costBasis ? (p.value - p.costBasis) / p.costBasis : null,
    weight: p.value / total, changePct: p.changePct ?? null, dayChange: null, priceSource: "live" as const,
  }));
  const cost = rows.reduce((s, r) => s + (r.costBasis ?? 0), 0);
  const unrealized = rows.reduce((s, r) => s + (r.pnl ?? 0), 0);
  return {
    portfolio: { id: name, name, platform: "Broker", base_currency: currency, benchmark: "SPY", created_at: "" },
    snapshots: [], lastSnapshot: { id: "s", as_of: "2026-11-27", cash, total_value: total, net_contributions: null, benchmark_value: null, source: "document" },
    transactions: [{ id: "1", date: "2026-06-11", type: "dividend", amount: 15, symbol: "AAA" }, { id: "2", date: "2026-06-11", type: "tax", amount: -4.5, symbol: "AAA" }, { id: "3", date: "2025-06-11", type: "dividend", amount: 99, symbol: "AAA" }],
    valuation: { positions: rows, cash, invested, total, cost, unrealized, unrealizedPct: cost ? unrealized / cost : null, realized: 0, byAssetType: [{ key: "stock", value: invested, weight: invested / total }, { key: "cash", value: cash, weight: cash / total }], dayChange: 10, dayChangePct: 0.01 },
    contributions: 900, net: total - 900, netPct: (total - 900) / 900,
    benchmark: { value: 950, diff: total - 950, symbol: "SPY" }, notes: {}, changeSinceLast: null, daysSinceDocument: 1, hasLivePrices: true, anchorHoldings: [],
    ...over,
  } as unknown as PortfolioView;
};

describe("cifras del resumen ejecutivo", () => {
  it("una cartera: total, resultado, liquidez, ingresos del año e índice", () => {
    const f = buildFacts([view("Raco", "USD", [{ symbol: "AAA", value: 600, costBasis: 500 }, { symbol: "BBB", value: 300, costBasis: 320 }], 100)], false, "2026-11-28")!;
    expect(f).toMatchObject({ scope: "Raco", all: false, currency: "USD", total: 1000, cash: 100, cashPct: 0.1, net: 100, income: 15, taxes: -4.5, positions: 2 });
    expect(f.netPct).toBeCloseTo(100 / 900, 6);
    expect(f.unrealized).toBe(80);
    expect(f.benchmark).toEqual({ symbol: "SPY", diff: 50 });
    expect(f.top.map((p) => p.symbol)).toEqual(["AAA", "BBB"]);
    expect(f.top[0].portfolio).toBeNull();
  });

  it("todo el patrimonio: suma las carteras de la misma moneda y avisa las que quedan afuera", () => {
    const f = buildFacts([
      view("Raco", "USD", [{ symbol: "AAA", value: 600, costBasis: 500 }], 100),
      view("Inviu", "USD", [{ symbol: "CCC", value: 250, costBasis: null }], 50),
      view("Pesos", "ARS", [{ symbol: "DDD", value: 90, costBasis: 90 }], 0),
      view("Vacía", "USD", [], 0),
    ], true, "2026-11-28")!;
    expect(f.scope).toBe("Patrimonio total");
    expect(f.total).toBe(1000);
    expect(f.portfolios.map((p) => [p.name, p.weight])).toEqual([["Raco", 0.7], ["Inviu", 0.3]]);
    expect(f.excluded).toEqual(["Pesos (ARS)"]);
    expect(f.top[0]).toMatchObject({ symbol: "AAA", portfolio: "Raco", weight: 0.6 });
    expect(f.benchmark).toBeNull();
    const text = factsText(f);
    expect(text).toContain("Valor total: US$ 1.000.");
    expect(text).toContain("Carteras: Raco US$ 700 (70,0%); Inviu US$ 300 (30,0%).");
    expect(text).toContain("No incluidas por estar en otra moneda: Pesos (ARS).");
  });

  it("sin datos no hay resumen", () => {
    expect(buildFacts([view("Vacía", "USD", [], 0)], false)).toBeNull();
  });

  it("aportes netos negativos: no se informa porcentaje", () => {
    const f = buildFacts([view("MP", "USD", [{ symbol: "FONDO", value: 63, costBasis: 63 }], 0, { contributions: -1021, net: 1084, netPct: null })], false)!;
    expect(f.netPct).toBeNull();
    expect(factsText(f)).toContain("sin porcentaje: se retiró más de lo aportado");
  });
});

describe("redacción con IA (API simulada)", () => {
  const facts = () => buildFacts([view("Raco", "USD", [{ symbol: "AAA", value: 600, costBasis: 500 }], 400)], false, "2026-11-28")!;
  const reply = (obj: unknown) => ({ stop_reason: "end_turn", content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj) }] });
  beforeEach(() => { create.mockReset(); process.env.ANTHROPIC_API_KEY = "test"; });

  it("devuelve titular, puntos y avisos, recortados a lo pedido", async () => {
    const pt = (title: string, text: string) => ({ title, text });
    create.mockResolvedValueOnce(reply({ headline: "  La cartera vale US$ 1.000. ", highlights: [pt("Qué movió el día.", " a "), pt("B", "b"), "c suelto", pt("D", "d"), pt("E", "e"), pt("F", "")], watch: [pt("X", "x"), pt("Y", "y"), pt("Z", "z")] }));
    const t = await writeSummary(facts());
    expect(t).toEqual({
      headline: "La cartera vale US$ 1.000.",
      highlights: [pt("Qué movió el día", "a"), pt("B", "b"), pt("", "c suelto"), pt("D", "d")],
      watch: [pt("X", "x"), pt("Y", "y")],
    });
    const sent = create.mock.calls[0][0];
    expect(sent.messages[0].content).toContain("Valor total: US$ 1.000.");
    expect(sent.messages[0].content).toContain("No recomiendes comprar, vender ni rebalancear");
  });

  it("si la IA falla o responde cualquier cosa, el resumen sale igual sin redacción", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("caído"), { status: 529 }));
    expect(await writeSummary(facts())).toBeNull();
    create.mockResolvedValueOnce(reply("no puedo"));
    expect(await writeSummary(facts())).toBeNull();
    expect(sanitizeSummary({ headline: "", highlights: ["a"] })).toBeNull();
    expect(sanitizeSummary({ headline: "Hola", highlights: [{ title: "Sin texto" }] })).toBeNull();
  });

  it("sin clave de IA no se llama a nadie", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(await writeSummary(facts())).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});

describe("orden del resumen", () => {
  it("el gráfico junta en «Otros» lo que pesa menos de 2%", () => {
    const f = buildFacts([view("Raco", "USD", [{ symbol: "AAA", value: 600, costBasis: 500 }], 400)], false)!;
    f.composition = [
      { key: "stock", label: "Acciones", value: 626, weight: 0.626 }, { key: "cash", label: "Liquidez", value: 368, weight: 0.368 },
      { key: "bond", label: "Bonos", value: 3, weight: 0.003 }, { key: "fund", label: "Fondos", value: 2, weight: 0.002 }, { key: "etf", label: "ETF", value: 1, weight: 0.001 },
    ];
    const s = slices(f);
    expect(s.map((x) => x.label)).toEqual(["Acciones", "Liquidez", "Otros"]);
    expect(s[2].weight).toBeCloseTo(0.006, 6);
    expect(s[0].color).toBe("#1e40af");
  });

  it("las cifras van de la más importante a la menos, con su aclaración", () => {
    const f = buildFacts([view("Raco", "USD", [{ symbol: "AAA", value: 600, costBasis: 500 }, { symbol: "BBB", value: 300, costBasis: 320 }], 100)], false, "2026-11-28")!;
    expect(figures(f).map((x) => x.k)).toEqual(["Resultado vs aportes", "Resultado no realizado", "Liquidez", "Dividendos e intereses 2026", "Contra SPY"]);
    expect(figures(f)[2]).toMatchObject({ v: "US$ 100", sub: "10,0% del total" });
  });
});

describe("PDF", () => {
  it("pasa a signos simples lo que la fuente del PDF no tiene", () => {
    expect(plain("−US$ 186.737 (−19,9%) “año” — niño…")).toBe('-US$ 186.737 (-19,9%) "año" - niño...');
  });
});
