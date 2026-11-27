import { describe, expect, it } from "vitest";
import { reconstruct, weeklyDates, closeOn } from "../src/lib/history";
import type { Transaction } from "../src/lib/model";

describe("evolución reconstruida", () => {
  it("deshace movimientos desde el corte y valoriza con el precio de cada fecha", () => {
    const txs: Transaction[] = [
      { date: "2026-01-02", type: "deposit", amount: 10000 },
      { date: "2026-01-05", type: "buy", symbol: "AAA", quantity: 50, price: 100, amount: -5000 },
      { date: "2026-02-02", type: "buy", symbol: "AAA", quantity: 10, price: 120, amount: -1200 },
      { date: "2026-02-10", type: "split", symbol: "AAA", quantity: 60, amount: 0 },
      { date: "2026-02-20", type: "dividend", symbol: "AAA", amount: 30 },
    ];
    const anchor = { asOf: "2026-02-27", holdings: [
      { symbol: "AAA", quantity: 120, assetType: "stock" as const, price: 65 },
      { symbol: "CASH", quantity: 3830, assetType: "cash" as const, marketValue: 3830 },
    ] };
    const prices = { AAA: [
      { date: "2026-01-09", close: 101 }, { date: "2026-02-06", close: 125 }, { date: "2026-02-13", close: 63 }, { date: "2026-02-27", close: 65 },
    ] };
    const pts = reconstruct(anchor, txs, ["2026-01-09", "2026-02-06", "2026-02-13", "2026-02-27"], prices, undefined);
    const by = Object.fromEntries(pts.map((p) => [p.date, p.value]));
    expect(by["2026-02-27"]).toBeCloseTo(120 * 65 + 3830, 6);
    expect(by["2026-02-13"]).toBeCloseTo(120 * 63 + 3800, 6); // antes del dividendo
    // Precios ajustados por el split 2:1 (como los da el proveedor): antes del split
    // se cuentan "acciones de hoy" (60 → 120) a precio ajustado (125/2).
    const adj = { AAA: prices.AAA.map((p) => (p.date < "2026-02-10" ? { ...p, close: p.close / 2 } : p)) };
    const pa = Object.fromEntries(reconstruct(anchor, txs, ["2026-01-09", "2026-02-06"], adj, undefined).map((p) => [p.date, p.value]));
    expect(pa["2026-02-06"]).toBeCloseTo(60 * 125 + 3800, 6); // antes del split, mismo valor real
    expect(pa["2026-01-09"]).toBeCloseTo(50 * 101 + 5000, 6); // antes de la 2ª compra
    expect(pts.every((p) => p.contributions === 10000)).toBe(true);
  });

  it("fechas semanales y cierre más cercano", () => {
    expect(weeklyDates("2026-11-01", "2026-11-27")).toEqual(["2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27"]);
    expect(closeOn([{ date: "2026-11-20", close: 10 }], "2026-11-23")).toBe(10);
    expect(closeOn([{ date: "2026-11-01", close: 10 }], "2026-11-23")).toBeNull();
  });
});

describe("evolución de una posición", () => {
  it("deshace compras, ventas y splits", async () => {
    const { positionHistory } = await import("../src/lib/history");
    const txs: Transaction[] = [
      { date: "2026-01-05", type: "buy", symbol: "AAA", quantity: 10, price: 100, amount: -1000 },
      { date: "2026-02-10", type: "split", symbol: "AAA", quantity: 10, amount: 0 },
      { date: "2026-03-02", type: "sell", symbol: "AAA", quantity: 5, price: 60, amount: 300 },
    ];
    const series = [{ date: "2026-01-02", close: 48 }, { date: "2026-01-09", close: 50 }, { date: "2026-02-13", close: 55 }, { date: "2026-03-06", close: 60 }];
    const pts = positionHistory(15, txs, ["2026-01-02", "2026-01-09", "2026-02-13", "2026-03-06"], series, null);
    const by = Object.fromEntries(pts.map((p) => [p.date, p]));
    expect(by["2026-03-06"].quantity).toBe(15);
    expect(by["2026-02-13"].quantity).toBe(20);
    expect(by["2026-01-09"].quantity).toBe(20); // 10 compradas = 20 de hoy (split 2:1)
    expect(by["2026-01-09"].value).toBe(1000);
    expect(by["2026-01-02"].quantity).toBe(0);
  });
});
