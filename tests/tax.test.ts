import { describe, expect, it } from "vitest";
import { classify, estimateTax, type SaleForTax } from "../src/lib/tax";

const ctx = { baseCurrency: "USD", platform: "Bull Market" };

describe("clasificación fiscal", () => {
  it("activos argentinos y CEDEAR", () => {
    expect(classify("AL30", "bond", "ARS", ctx)).toBe("ar_bond");
    expect(classify("S31E6", "bond", "ARS", ctx)).toBe("ar_bond");
    expect(classify("BPOD7", "bond", "ARS", ctx)).toBe("ar_bond");
    expect(classify("YMCHO", "bond", "ARS", ctx)).toBe("on");
    expect(classify("PAMP", "stock", "ARS", ctx)).toBe("ar_stock");
    expect(classify("GLD", "etf", "ARS", ctx)).toBe("cedear");
    expect(classify("META", "stock", "ARS", ctx)).toBe("cedear");
    expect(classify("AXIS E.DOLAR A", "fund", "ARS", ctx)).toBe("ar_fund");
  });
  it("exterior y cripto", () => {
    expect(classify("AAPL", "stock", "USD", { baseCurrency: "USD", platform: "Pershing" })).toBe("foreign_stock");
    expect(classify("VOO", "etf", "USD", { baseCurrency: "USD", platform: "Interactive Brokers" })).toBe("foreign_stock");
    expect(classify("BTC", "other", "USD", { baseCurrency: "USD", platform: "Binance" })).toBe("crypto");
    expect(classify("XYZ", "other", "USD", { baseCurrency: "USD", platform: "Pershing" })).toBe("foreign_stock");
    expect(classify("WMT", "other", "ARS", ctx)).toBe("cedear");
    expect(classify("MERCADO FONDO", "other", "ARS", ctx)).toBe("other");
  });
});

describe("impuesto estimado", () => {
  const sales: SaleForTax[] = [
    { symbol: "AAPL", date: "2026-03-01", result: 1000, cls: "foreign_stock" },
    { symbol: "VOO", date: "2026-05-01", result: -400, cls: "foreign_stock" },
    { symbol: "IEUR", date: "2026-06-01", result: 200, cls: "foreign_fund" },
    { symbol: "BTC", date: "2026-07-01", result: -300, cls: "crypto" },
    { symbol: "GLD", date: "2026-01-08", result: 482, cls: "cedear" },
    { symbol: "AL30", date: "2026-02-08", result: 50, cls: "ar_bond" },
    { symbol: "NVDA", date: "2026-02-08", result: null, cls: "foreign_stock" },
    { symbol: "MSFT", date: "2025-02-08", result: 999, cls: "foreign_stock" },
  ];

  it("15 % sobre el neto de fuente extranjera; exentos en cero; quebranto de cripto aparte", () => {
    const e = estimateTax(sales, 2026, "persona_ar", 12);
    const by = Object.fromEntries(e.lines.map((l) => [l.cls, l]));
    // extranjera: 1000 − 400 + 200 = 800 → 120 de impuesto, repartido entre acciones (600) y fondos (200)
    expect(by.foreign_stock.tax).toBeCloseTo(90, 6);
    expect(by.foreign_fund.tax).toBeCloseTo(30, 6);
    expect(by.crypto.tax).toBe(0);
    expect(by.cedear.tax).toBe(0);
    expect(by.ar_bond.tax).toBe(0);
    expect(e.total).toBeCloseTo(120, 6);
    expect(e.carryover).toEqual([{ source: "argentina", amount: -300 }]);
    expect(e.unknown).toBe(1);
    expect(e.income).toBe(12);
    expect(by.foreign_stock).toMatchObject({ sales: 2, gains: 1000, losses: -400, net: 600, symbols: ["AAPL", "VOO"] });
  });

  it("otro año y otro perfil", () => {
    expect(estimateTax(sales, 2025, "persona_ar").total).toBeCloseTo(999 * 0.15, 6);
    expect(estimateTax(sales, 2026, "empresa").total).toBe(0);
    expect(estimateTax(sales, 2024, "persona_ar").lines).toEqual([]);
  });
});

describe("pérdidas para compensar", () => {
  it("solo contra ganancia gravada de la misma fuente, y hasta agotarla", async () => {
    const { harvestIdeas } = await import("../src/lib/tax");
    const e = estimateTax([
      { symbol: "AAPL", date: "2026-03-01", result: 1000, cls: "foreign_stock" },
      { symbol: "GLD", date: "2026-01-08", result: 5000, cls: "cedear" }, // exento: no cuenta
    ], 2026, "persona_ar");
    const ideas = harvestIdeas(e, [
      { symbol: "NVDA", pnl: -700, cls: "foreign_stock" },
      { symbol: "VOO", pnl: -600, cls: "foreign_stock" },
      { symbol: "BTC", pnl: -900, cls: "crypto" }, // otra fuente, sin ganancia que compensar
      { symbol: "MSFT", pnl: 300, cls: "foreign_stock" },
    ]);
    expect(ideas).toEqual([
      { symbol: "NVDA", pnl: -700, offsets: 700, saves: 105 },
      { symbol: "VOO", pnl: -600, offsets: 300, saves: 45 },
    ]);
    expect(harvestIdeas({ ...e, profile: "empresa" }, [{ symbol: "NVDA", pnl: -700, cls: "foreign_stock" }])).toEqual([]);
  });
});
