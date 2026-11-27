import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { convertImport, isLocalListing, normCurrency } from "../src/lib/fx";
import { fixFutureDate, mergeDocuments, parseDocument } from "../src/lib/import/pipeline";
import type { CanonicalImport, ParsedDocument } from "../src/lib/model";

describe("monedas", () => {
  it("normaliza códigos de moneda", () => {
    expect(normCurrency("U$S")).toBe("USD");
    expect(normCurrency("$")).toBe("ARS");
    expect(normCurrency("Pesos")).toBe("ARS");
    expect(normCurrency("usd")).toBe("USD");
    expect(isLocalListing("ARS", "USD")).toBe(true);
    expect(isLocalListing("USD", "USD")).toBe(false);
    expect(isLocalListing(null, "USD")).toBe(false);
  });

  it("convierte tenencias y movimientos a la moneda base guardando el original", () => {
    const data: CanonicalImport = {
      currency: "USD", asOf: "2026-11-27", cash: null, fx: { ARS: 1500 },
      holdings: [
        { symbol: "NVDA", assetType: "stock", quantity: 10, price: 15000, marketValue: 150000, costBasis: 120000, currency: "ARS" },
        { symbol: "ARS", assetType: "cash", quantity: 300000, price: 1, marketValue: 300000, currency: "ARS" },
        { symbol: "FUND", assetType: "fund", quantity: 100, price: 1, marketValue: 100, currency: "USD" },
      ],
      transactions: [
        { date: "2026-01-10", type: "deposit", amount: 1_000_000, currency: "ARS", description: "Depósito" },
        { date: "2026-01-10", type: "deposit", amount: 500, currency: "USD" },
      ],
    };
    const rate = (c: string, d: string | null) => (c === "ARS" ? (d === "2026-11-27" ? 1500 : 1250) : null);
    const r = convertImport(data, "USD", rate);
    expect(r.data.holdings[0].marketValue).toBeCloseTo(100);
    expect(r.data.holdings[0].costBasis).toBeCloseTo(80);
    expect(r.data.holdings[0].currency).toBe("ARS");
    expect(r.data.holdings[1].quantity).toBeCloseTo(200);
    expect(r.data.holdings[2].marketValue).toBe(100);
    expect(r.data.transactions[0].amount).toBeCloseTo(800);
    expect(r.data.transactions[0].description).toContain("ARS 1.000.000,00");
    expect(r.data.transactions[1].amount).toBe(500);
    expect(r.data.cash).toBeCloseTo(200);
  });

  it("no acepta fechas de corte futuras", () => {
    const doc: ParsedDocument = { fileName: "Tenencias-2026-11-27.xlsx", kind: "holdings", method: "ai", warnings: [],
      data: { currency: "USD", asOf: "2026-11-30", holdings: [], transactions: [] } as CanonicalImport };
    const out = fixFutureDate(doc, "2026-11-27");
    expect(out.data.asOf).toBe("2026-11-27");
    expect(out.warnings[0]).toContain("futura");
  });
});

const dir = "tests/fixtures/private/inviu";
describe.skipIf(!existsSync(dir))("Inviu (archivos reales)", () => {
  const load = (name: string) => {
    const buf = readFileSync(`${dir}/${name}`);
    return parseDocument({ name, buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer });
  };
  it("lee las tenencias sin IA, con secciones, cantidades y el MEP del archivo", async () => {
    const d = await load("Tenencias-244568-2026-11-27.xlsx");
    expect(d.method).toBe("tabular");
    expect(d.kind).toBe("holdings");
    expect(d.data.asOf).toBe("2026-11-27");
    expect(d.data.fx?.ARS).toBeCloseTo(1657.826);
    const by = Object.fromEntries(d.data.holdings.map((h) => [h.symbol, h]));
    expect(Object.keys(by).length).toBe(15);
    expect(by.AL35.assetType).toBe("bond");
    expect(by.AL35.quantity).toBe(406);
    expect(by.PAMP.assetType).toBe("stock");
    expect(by.GLD.assetType).toBe("etf");
    expect(by.NVDA.currency).toBe("ARS");
    expect(by["AXIS E.DOLAR A"].assetType).toBe("fund");
    expect(by.ARS.assetType).toBe("cash");
    expect(by.USD.assetType).toBe("cash");
    expect(by.USD.marketValue).toBeCloseTo(37.27 * 1657.826);
    expect(by.MSFT.costBasis).toBeCloseTo(21371.376584 * 101);
    const conv = convertImport(mergeDocuments([d]), "USD", () => d.data.fx!.ARS);
    const total = conv.data.holdings.reduce((s, h) => s + (h.marketValue ?? 0), 0);
    expect(total).toBeGreaterThan(10000);
    expect(conv.data.holdings.find((h) => h.symbol === "USD")!.marketValue).toBeCloseTo(37.27);
  });
  it("lee las órdenes: las cauciones son movimientos internos sin importe", async () => {
    const d = await load("inviu-ordenes-2026-11-27T19_30_07.976Z.xlsx");
    expect(d.method).toBe("tabular");
    expect(d.kind).toBe("transactions");
    expect(d.data.transactions.length).toBe(0);
    expect(d.warnings.join(" ")).not.toContain("sin tipo");
    expect(d.warnings.join(" ")).toContain("cauciones");
  });
});

describe("cauciones y PDF por partes", () => {
  it("omite las cauciones", async () => {
    const { dropRepos } = await import("../src/lib/import/pipeline");
    const out = dropRepos({ currency: "ARS", holdings: [], transactions: [
      { date: "2026-11-20", type: "other", amount: -1000, currency: "ARS", description: "Caución colocadora" },
      { date: "2026-11-24", type: "other", amount: 1003.5, currency: "ARS", description: "REVERSE_REPURCHASE_AGREEMENT_EXPIRATION APCOLFUT" },
      { date: "2026-11-24", type: "buy", symbol: "X", quantity: 1, amount: -10, currency: "ARS" },
    ] } as CanonicalImport);
    expect(out.dropped).toBe(2);
    expect(out.data.transactions.length).toBe(1);
  });
  it("no corta una fila entre partes", async () => {
    const { chunkText } = await import("../src/lib/import/pipeline");
    const text = ["Compra 01/01/2026 AAA", "-100,00", "Compra 02/01/2026 BBB", "-200,00", "Venta 03/01/2026 CCC", "300,00"].join("\n");
    const parts = chunkText(text, 20);
    expect(parts.length).toBe(3);
    expect(parts[0]).toContain("-100,00");
    expect(parts[1].startsWith("Compra 02/01/2026")).toBe(true);
  });
});
