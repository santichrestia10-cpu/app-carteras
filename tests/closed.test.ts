import { describe, expect, it } from "vitest";
import { closedPositions, holdingLabel, summarize } from "../src/lib/closed";
import type { Transaction } from "../src/lib/model";

const tx = (date: string, type: Transaction["type"], symbol: string | null, extra: Partial<Transaction> = {}): Transaction =>
  ({ date, type, symbol, quantity: null, price: null, fees: null, amount: null, currency: "USD", description: null, ...extra });
const hold = (symbol: string, quantity: number, costBasis: number | null = null) =>
  ({ symbol, name: null, assetType: "stock" as const, quantity, price: null, marketValue: null, costBasis, currency: "USD" });

describe("posiciones cerradas con cantidades (PEPS)", () => {
  const transactions = [
    tx("2025-01-10", "buy", "AAPL", { quantity: 10, price: 100, fees: 2, amount: -1002 }),
    tx("2025-03-01", "buy", "AAPL", { quantity: 10, price: 120, amount: -1200 }),
    tx("2025-04-01", "dividend", "AAPL", { amount: 5 }),
    tx("2025-04-01", "tax", "AAPL", { amount: -1 }),
    tx("2025-06-01", "sell", "AAPL", { quantity: 15, price: 150, fees: 3, amount: 2247 }),
    tx("2026-01-10", "sell", "AAPL", { quantity: 5, price: 160, amount: 800 }),
    tx("2026-01-20", "dividend", "AAPL", { amount: 2 }), // llega después de cerrar: se suma igual
    tx("2026-02-01", "buy", "AAPL", { quantity: 3, price: 170, amount: -510 }), // nueva posición
  ];
  const { closed, openRealized } = closedPositions({ transactions, snapshots: [], openSymbols: new Set(["AAPL"]) });

  it("una posición cerrada con dos compras y dos ventas", () => {
    expect(closed).toHaveLength(1);
    const c = closed[0];
    expect(c).toMatchObject({ symbol: "AAPL", start: "2025-01-10", end: "2026-01-10", days: 365, quantity: 20, buys: 2, cost: 2202, proceeds: 3047, fees: 5, income: 7, withholding: -1, inferred: false });
    expect(c.result).toBeCloseTo(3047 + 7 - 2202, 6);
    expect(c.returnPct).toBeCloseTo(852 / 2202, 6);
    expect(c.annualizedPct).toBeCloseTo(852 / 2202, 6); // justo un año
  });

  it("cada venta se empareja con los lotes más viejos", () => {
    const [s1, s2] = closed[0].sales;
    // 15 vendidas: 10 del lote a 100,2 (1002) + 5 del lote a 120 (600)
    expect(s1).toMatchObject({ date: "2025-06-01", quantity: 15, proceeds: 2247, since: "2025-01-10" });
    expect(s1.cost).toBeCloseTo(1602, 6);
    expect(s1.result).toBeCloseTo(645, 6);
    expect(s2).toMatchObject({ date: "2026-01-10", quantity: 5, proceeds: 800, since: "2025-03-01" });
    expect(s2.cost).toBeCloseTo(600, 6);
  });

  it("la compra posterior abre otra posición, que sigue abierta", () => {
    expect(openRealized).toEqual([]);
  });

  it("resumen", () => {
    const s = summarize(closed);
    expect(s).toMatchObject({ known: 1, unknown: 0, wins: 1, losses: 0, avgDays: 365, fees: 5, income: 7, withholding: -1, years: [2026] });
    expect(s.result).toBeCloseTo(852, 6);
  });
});

describe("ventas parciales de una posición abierta", () => {
  it("quedan aparte, con su resultado", () => {
    const transactions = [
      tx("2025-01-10", "buy", "MSFT", { quantity: 10, price: 100, amount: -1000 }),
      tx("2025-06-01", "sell", "MSFT", { quantity: 4, price: 150, amount: 600 }),
    ];
    const { closed, openRealized } = closedPositions({ transactions, snapshots: [], openSymbols: new Set(["MSFT"]) });
    expect(closed).toEqual([]);
    expect(openRealized).toHaveLength(1);
    expect(openRealized[0].result).toBeCloseTo(200, 6);
  });
});

describe("sin cantidades (solo montos, como Inviu)", () => {
  const transactions = [
    tx("2025-08-12", "buy", "GLD", { amount: -1437 }),
    tx("2026-01-08", "sell", "GLD", { amount: 1919 }),
    tx("2026-02-06", "buy", "GLD", { amount: -1031 }),
    tx("2025-08-13", "buy", "META", { amount: -765 }),
    tx("2025-09-30", "dividend", "META", { amount: 1 }),
    tx("2026-02-20", "sell", "META", { amount: 646 }),
  ];

  it("un corte sin el activo entre la venta y la recompra confirma el cierre", () => {
    const snapshots = [{ asOf: "2026-01-31", holdings: [hold("META", 3)] }];
    const { closed, openRealized } = closedPositions({ transactions, snapshots, openSymbols: new Set(["GLD"]) });
    expect(closed.map((c) => c.symbol)).toEqual(["META", "GLD"]);
    const gld = closed[1];
    expect(gld).toMatchObject({ start: "2025-08-12", end: "2026-01-08", quantity: null, cost: 1437, proceeds: 1919, result: 482, inferred: true });
    expect(gld.sales[0]).toMatchObject({ result: 482, cost: 1437 });
    // META: no hay compra posterior y hoy no está en cartera → cerrada
    expect(closed[0]).toMatchObject({ symbol: "META", result: 646 + 1 - 765 });
    expect(openRealized).toEqual([]);
  });

  it("sin corte en el medio no se puede saber si cerró: la venta queda sin resultado", () => {
    const { closed, openRealized } = closedPositions({ transactions, snapshots: [], openSymbols: new Set(["GLD"]) });
    expect(closed.map((c) => c.symbol)).toEqual(["META"]);
    expect(openRealized).toEqual([{ symbol: "GLD", sales: [expect.objectContaining({ result: null })], result: null }]);
  });
});

describe("lo que ya se tenía antes del historial", () => {
  it("el primer corte es el lote inicial, con su costo", () => {
    const snapshots = [{ asOf: "2025-01-31", holdings: [hold("NVDA", 10, 500)] }];
    const transactions = [tx("2025-06-01", "sell", "NVDA", { quantity: 10, price: 90, amount: 900 })];
    const { closed } = closedPositions({ transactions, snapshots, openSymbols: new Set() });
    expect(closed[0]).toMatchObject({ symbol: "NVDA", start: "2025-01-31", cost: 500, result: 400, costUnknown: false });
  });

  it("sin costo en el corte, el resultado queda desconocido", () => {
    const snapshots = [{ asOf: "2025-01-31", holdings: [hold("NVDA", 10)] }];
    const transactions = [tx("2025-06-01", "sell", "NVDA", { quantity: 10, price: 90, amount: 900 })];
    const { closed } = closedPositions({ transactions, snapshots, openSymbols: new Set() });
    expect(closed[0]).toMatchObject({ symbol: "NVDA", costUnknown: true, result: null, proceeds: 900 });
    expect(summarize(closed)).toMatchObject({ known: 0, unknown: 1 });
  });
});

describe("casos de cripto", () => {
  it("un airdrop vendido es ganancia pura; una transferencia enviada no tiene precio de salida", () => {
    const transactions = [
      tx("2025-01-02", "transfer_in", "BIO", { quantity: 0.86, amount: 0, description: "Rendimiento en BIO (Binance)" }),
      tx("2025-01-20", "sell", "BIO", { quantity: 0.86, amount: 0.28 }),
      tx("2025-03-01", "buy", "ETH", { quantity: 1, price: 2000, amount: -2000 }),
      tx("2025-04-01", "transfer_out", "ETH", { quantity: 1, amount: 0 }),
    ];
    const { closed } = closedPositions({ transactions, snapshots: [], openSymbols: new Set() });
    expect(closed.find((c) => c.symbol === "BIO")).toMatchObject({ cost: 0, result: 0.28, returnPct: null });
    expect(closed.find((c) => c.symbol === "ETH")).toMatchObject({ transferredOut: true, result: null });
  });

  it("split: las cantidades de los lotes se ajustan", () => {
    const transactions = [
      tx("2025-01-01", "buy", "X", { quantity: 10, price: 100, amount: -1000 }),
      tx("2025-02-01", "split", "X", { quantity: 10 }),
      tx("2025-03-01", "sell", "X", { quantity: 20, price: 60, amount: 1200 }),
    ];
    const { closed } = closedPositions({ transactions, snapshots: [], openSymbols: new Set() });
    expect(closed[0]).toMatchObject({ quantity: 20, cost: 1000, result: 200 });
  });
});

describe("comparación con el índice", () => {
  it("el mismo dinero en el índice durante el mismo tiempo", () => {
    const closes: Record<string, number> = { "2025-01-10": 100, "2025-03-01": 110, "2025-06-01": 121 };
    const transactions = [
      tx("2025-01-10", "buy", "A", { quantity: 1, price: 1000, amount: -1000 }),
      tx("2025-03-01", "buy", "A", { quantity: 1, price: 1100, amount: -1100 }),
      tx("2025-06-01", "sell", "A", { quantity: 2, price: 1300, amount: 2600 }),
    ];
    const { closed } = closedPositions({ transactions, snapshots: [], openSymbols: new Set(), benchClose: (d) => closes[d] ?? null });
    // 1000 × 1,21 + 1100 × 1,1 = 2420 → el índice habría dado +320; la posición dio +500
    expect(closed[0].benchmark!.result).toBeCloseTo(320, 6);
    expect(closed[0].benchmark!.diff).toBeCloseTo(180, 6);
  });
});

describe("etiqueta de tenencia", () => {
  it("en palabras", () => {
    expect(holdingLabel(1)).toBe("1 día");
    expect(holdingLabel(20)).toBe("20 días");
    expect(holdingLabel(95)).toBe("3 meses");
    expect(holdingLabel(365)).toBe("1 año");
    expect(holdingLabel(589)).toBe("1 año y 7 meses");
    expect(holdingLabel(800)).toBe("2 años y 2 meses");
  });
});

describe("venta sin compra en el historial", () => {
  it("queda como posición cerrada con costo desconocido, para cargarlo a mano", () => {
    const transactions = [tx("2025-06-01", "sell", "ZZZ", { quantity: 3, price: 10, amount: 30 })];
    const { closed } = closedPositions({ transactions, snapshots: [], openSymbols: new Set() });
    expect(closed[0]).toMatchObject({ symbol: "ZZZ", costUnknown: true, result: null, proceeds: 30, quantity: 3, start: "2025-06-01", end: "2025-06-01" });
  });

  it("con el costo cargado a mano, el resultado se calcula y el lote del corte se ignora", () => {
    const snapshots = [{ asOf: "2025-01-31", holdings: [hold("NVDA", 10)] }];
    const transactions = [
      tx("2025-01-15", "transfer_in", "NVDA", { quantity: 10, price: 50, description: "Costo de compra cargado a mano (tenencia anterior al historial)" }),
      tx("2025-06-01", "sell", "NVDA", { quantity: 10, price: 90, amount: 900 }),
    ];
    const { closed } = closedPositions({ transactions, snapshots, openSymbols: new Set() });
    expect(closed[0]).toMatchObject({ symbol: "NVDA", start: "2025-01-15", cost: 500, result: 400, costUnknown: false, quantity: 10 });
  });
});

describe("varias ventas seguidas sin cantidades", () => {
  it("la posición se cierra en la última venta, no en la primera", () => {
    const transactions = [
      tx("2026-02-06", "buy", "SLV", { amount: -986 }),
      tx("2026-05-12", "sell", "SLV", { amount: 657 }),
      tx("2026-08-11", "sell", "SLV", { amount: 333 }),
    ];
    const snapshots = [{ asOf: "2026-05-31", holdings: [] }, { asOf: "2026-08-31", holdings: [] }];
    const { closed } = closedPositions({ transactions, snapshots, openSymbols: new Set() });
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ start: "2026-02-06", end: "2026-08-11", cost: 986, proceeds: 990, result: 4, inferred: true });
    expect(closed[0].sales).toHaveLength(2);
  });
});

describe("fondo de una billetera", () => {
  it("las suscripciones y rescates del fondo no son posiciones cerradas", () => {
    const transactions = [
      tx("2025-01-01", "buy", "MERCADO FONDO", { quantity: 100, price: 1, amount: -100, description: "Suscripción de cuotapartes" }),
      tx("2025-02-01", "sell", "MERCADO FONDO", { quantity: 100, price: 1.02, amount: 102, description: "Rescate de cuotapartes" }),
    ];
    expect(closedPositions({ transactions, snapshots: [], openSymbols: new Set() }).closed).toEqual([]);
  });
});
