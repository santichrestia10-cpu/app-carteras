import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { reconcile, splitTransaction } from "../src/lib/reconcile";
import { buildState, value, netContributions, benchmarkValue } from "../src/lib/portfolio";
import { mergeDocuments, parseDocument } from "../src/lib/import/pipeline";
import type { CanonicalImport, Holding, Transaction } from "../src/lib/model";

const h = (symbol: string, quantity: number, extra: Partial<Holding> = {}): Holding => ({ symbol, quantity, assetType: "stock", ...extra });

describe("reconciliación", () => {
  const prev = { asOf: "2026-11-03", cash: 1000, holdings: [h("SNDK", 62), h("MU", 156), h("FORS", 1000, { assetType: "cash", marketValue: 1000 })] };

  it("detecta un split 8:1 y un efectivo que no cuadra", () => {
    const batch: CanonicalImport = {
      currency: "USD", asOf: "2026-11-27", cash: 1030,
      holdings: [h("SNDK", 496), h("MU", 156), h("FORS", 1030, { assetType: "cash", marketValue: 1030 })],
      transactions: [{ date: "2026-11-15", type: "dividend", symbol: "MU", amount: 23.4 }],
    };
    const r = reconcile(prev, new Set(), batch);
    expect(r.issues).toContainEqual({ kind: "split", symbol: "SNDK", from: 62, to: 496, factor: 8 });
    const gap = r.issues.find((i) => i.kind === "cash_gap");
    expect(gap && gap.kind === "cash_gap" && Math.round(gap.diff * 100) / 100).toBe(6.6);
  });

  it("una compra registrada explica la diferencia", () => {
    const batch: CanonicalImport = {
      currency: "USD", asOf: "2026-11-27", cash: null,
      holdings: [h("SNDK", 62), h("MU", 200), h("GOOGL", 10)],
      transactions: [{ date: "2026-11-10", type: "buy", symbol: "MU", quantity: 44, amount: -1 }],
    };
    const kinds = reconcile(prev, new Set(), batch).issues.map((i) => i.kind);
    expect(kinds).toEqual(["new_position"]);
  });

  it("avisa una posición que desaparece", () => {
    const batch: CanonicalImport = { currency: "USD", asOf: "2026-11-27", cash: null, holdings: [h("MU", 156)], transactions: [] };
    expect(reconcile(prev, new Set(), batch).issues).toContainEqual({ kind: "closed_position", symbol: "SNDK", quantity: 62 });
  });
});

describe("cálculos", () => {
  it("aplica movimientos sobre el corte y calcula el resultado", () => {
    const snap = { asOf: "2026-11-03", holdings: [h("SNDK", 62, { costBasis: 93128.05, price: 1122 }), h("CASH", 500, { assetType: "cash", marketValue: 500 })] };
    const split = splitTransaction({ kind: "split", symbol: "SNDK", from: 62, to: 496, factor: 8 }, "2026-11-19");
    const txs: Transaction[] = [split, { date: "2026-11-20", type: "sell", symbol: "SNDK", quantity: 96, price: 100, amount: 9600 }];
    const st = buildState(snap, txs);
    const sndk = st.positions.find((p) => p.symbol === "SNDK")!;
    expect(sndk.quantity).toBe(400);
    expect(sndk.costBasis).toBeCloseTo(93128.05 * (400 / 496), 4);
    expect(st.cash).toBe(10100);
    const v = value(st, { SNDK: { price: 73.61 } });
    expect(v.total).toBeCloseTo(400 * 73.61 + 10100, 6);
    expect(v.byAssetType.map((g) => g.key)).toEqual(["stock", "cash"]);
  });

  it("aportes y comparación con un índice", () => {
    const txs: Transaction[] = [
      { date: "2025-10-06", type: "deposit", amount: 329985 },
      { date: "2026-05-11", type: "deposit", amount: 209985 },
      { date: "2026-06-01", type: "withdrawal", amount: -10000 },
    ];
    expect(netContributions(txs)).toBe(529970);
    const prices: Record<string, number> = { "2025-10-06": 671.61, "2026-05-11": 739.3, "2026-06-01": 750 };
    const v = benchmarkValue(txs, (d) => prices[d] ?? null, 689.81)!;
    expect(v).toBeCloseTo((329985 / 671.61 + 209985 / 739.3 - 10000 / 750) * 689.81, 4);
  });
});

const dir = "tests/fixtures/private";
describe.runIf(existsSync(`${dir}/pershing-holdings.xlsx`))("carga real de Pershing (3 archivos)", () => {
  it("combina tenencias, costos por lote y movimientos", async () => {
    const files = ["pershing-holdings.xlsx", "pershing-ugl.xlsx", "pershing-history.xlsx"];
    const docs = await Promise.all(files.map(async (f) => parseDocument({ name: f === "pershing-ugl.xlsx" ? "UnrealizedGainLoss_11_03_2026.xlsx" : f, buffer: (await readFile(`${dir}/${f}`)).buffer as ArrayBuffer })));
    expect(docs.map((d) => d.kind)).toEqual(["holdings", "gains", "transactions"]);
    const merged = mergeDocuments(docs);
    expect(merged.platform).toBe("Pershing");
    expect(merged.asOf).toBe("2026-11-03");
    expect(merged.cash).toBeCloseTo(188681.48, 2);
    const mu = merged.holdings.find((x) => x.symbol === "MU")!;
    expect(mu.costBasis).toBeCloseTo(148617, 2);
    expect(merged.transactions).toHaveLength(12);
    const st = buildState({ asOf: merged.asOf!, holdings: merged.holdings }, merged.transactions);
    const v = value(st, {});
    expect(v.total).toBeCloseTo(918452.89, 1);
  });
});

describe.runIf(existsSync(`${dir}/raco-migracion.json`))("migración Raco + exports Pershing", () => {
  it("arma la cartera completa con el split aplicado", async () => {
    const names = ["raco-migracion.json", "pershing-holdings.xlsx", "pershing-ugl.xlsx", "pershing-history.xlsx"];
    const docs = await Promise.all(names.map(async (f) => parseDocument({ name: f === "pershing-ugl.xlsx" ? "UnrealizedGainLoss_11_03_2026.xlsx" : f, buffer: (await readFile(`${dir}/${f}`)).buffer as ArrayBuffer })));
    expect(docs[0].history).toHaveLength(15);
    const merged = mergeDocuments(docs);
    // GOOGL (29/10) viene en la planilla y en History: no se duplica.
    expect(merged.transactions.filter((t) => t.symbol === "GOOGL" && t.type === "buy")).toHaveLength(1);
    expect(netContributions(merged.transactions)).toBeCloseTo(940626.4, 2);
    const st = buildState({ asOf: merged.asOf!, holdings: merged.holdings }, merged.transactions);
    expect(st.positions.find((p) => p.symbol === "SNDK")!.quantity).toBe(496);
    expect(st.positions.find((p) => p.symbol === "SNDK")!.costBasis).toBeCloseTo(93128.05, 2);
  });
});

describe("combinación de documentos del mismo día", () => {
  it("un resumen de saldos sin posiciones no le gana al archivo de tenencias", () => {
    const base = { platform: null, accountName: null, currency: "USD", asOf: "2026-11-27", transactions: [], cash: null };
    const statement = { fileName: "Balances_Summary.xlsx", kind: "statement" as const, method: "ai" as const, warnings: [],
      data: { ...base, holdings: [h("CASH", 96769.32, { assetType: "cash", marketValue: 96769.32 })] } };
    const holdings = { fileName: "Holdings.xlsx", kind: "holdings" as const, method: "tabular" as const, warnings: [],
      data: { ...base, holdings: [h("NVDA", 773), h("MU", 169), h("FORS", 96420.99, { assetType: "cash", marketValue: 96420.99 })] } };
    const gains = { fileName: "UGL.xlsx", kind: "gains" as const, method: "tabular" as const, warnings: [],
      data: { ...base, holdings: [h("NVDA", 773, { costBasis: 160000 }), h("MU", 169, { costBasis: 158000 })] } };
    const m = mergeDocuments([statement, holdings, gains]);
    expect(m.holdings.filter((x) => x.assetType !== "cash")).toHaveLength(2);
    expect(m.cash).toBeCloseTo(96420.99, 2);
    expect(m.holdings.find((x) => x.symbol === "NVDA")!.costBasis).toBe(160000);
  });
  it("varias capturas de tenencias del mismo día se completan entre sí", () => {
    const base = { platform: null, accountName: null, currency: "USD", transactions: [], cash: null };
    const shot = (name: string, asOf: string | null, hs: ReturnType<typeof h>[]) => ({ fileName: name, kind: "holdings" as const, method: "ai" as const, warnings: [], data: { ...base, asOf, holdings: hs } });
    const m = mergeDocuments([
      shot("1.png", "2026-11-27", [h("AAPL", 10), h("MSFT", 5), h("USD", 100, { assetType: "cash", marketValue: 100 })]),
      shot("2.png", "2026-11-27", [h("MSFT", 5), h("NVDA", 3)]),
      shot("3.png", null, [h("GGAL", 7)]),
      shot("viejo.png", "2026-10-01", [h("XOM", 1)]),
    ]);
    expect(m.holdings.map((x) => x.symbol).sort()).toEqual(["AAPL", "GGAL", "MSFT", "NVDA", "USD"]);
    expect(m.cash).toBe(100);
  });
});
