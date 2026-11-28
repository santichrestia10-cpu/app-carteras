import { describe, expect, it } from "vitest";
import { canonSymbol, markInternalTransfers } from "../src/lib/import/dedupe";
import { cleanUp, mergeDocuments } from "../src/lib/import/pipeline";
import { reconcile } from "../src/lib/reconcile";
import { txKey } from "../src/lib/keys";
import type { ParsedDocument, Transaction } from "../src/lib/model";

const tx = (date: string, type: Transaction["type"], amount: number, symbol: string | null = null, quantity: number | null = null, description = ""): Transaction =>
  ({ date, type, amount, symbol, quantity, description });
const doc = (fileName: string, kind: ParsedDocument["kind"], transactions: Transaction[], holdings: ParsedDocument["data"]["holdings"] = [], asOf: string | null = null): ParsedDocument =>
  cleanUp({ fileName, kind, method: "ai", warnings: [], data: { currency: "USD", asOf, holdings, transactions, cash: null } }, "2026-11-27");

/** Caso real: extracto de actividad + historial de transacciones del mismo broker. */
const statement = () => doc("extracto.pdf", "holdings", [
  tx("2026-02-03", "deposit", 30009, null, null, "Transferencia de Fondos Electrónica"),
  tx("2026-03-30", "buy", -3000.97, "MELI", 1.848),
  tx("2026-03-30", "buy", -6000.98, "MSFT", 16.5862),
  tx("2026-03-30", "buy", -9003.3, "NU", 659.5821),
  tx("2026-04-01", "buy", -6010.8, "BTC.USD-PAXOS", 0.0876, "Compra Bitcoin (Paxos)"),
  tx("2026-05-11", "buy", -4906.03, "MELI", 3),
  tx("2026-06-11", "dividend", 15.09, "MSFT"),
], [
  { symbol: "NU", assetType: "stock", quantity: 659.5821, price: 12.36, marketValue: 8152 },
  { symbol: "MSFT", assetType: "stock", quantity: 16.5862, price: 489.93, marketValue: 8126 },
  { symbol: "MELI", assetType: "stock", quantity: 4.848, price: 1467.3, marketValue: 7113 },
  { symbol: "BTC", assetType: "crypto", quantity: 0.0876, price: 60696.9, marketValue: 5316 },
  { symbol: "USD", assetType: "cash", quantity: 1136.62, marketValue: 1136.62 },
], "2026-11-26");
const history = () => doc("historial.pdf", "transactions", [
  tx("2026-02-03", "deposit", 30009, null, null, "Transferencia de Fondos Electrónica"),
  tx("2026-03-30", "buy", -1623.82, "MELI", 1),
  tx("2026-03-30", "buy", -1377.15, "MELI", 0.85),
  tx("2026-03-30", "buy", -8.02, "NU", 0.58),
  tx("2026-03-30", "buy", 0, "NU", null, "Compra NU (cantidad 0.00)"),
  tx("2026-03-30", "buy", -8995.27, "NU", 659),
  tx("2026-03-30", "buy", -213.06, "MSFT", 0.59),
  tx("2026-03-30", "buy", -5787.92, "MSFT", 16),
  tx("2026-04-01", "buy", -321.73, "BTC", null),
  tx("2026-04-01", "buy", -1371.39, "BTC", 0.02),
  tx("2026-04-01", "buy", -4317.68, "BTC", 0.06),
  tx("2026-04-01", "deposit", 6010.8, null, null, "Transferencia del sistema de U***62773"),
  tx("2026-04-01", "withdrawal", -6010.8, null, null, "Transferencia del sistema a U***62773-P"),
  tx("2026-05-11", "buy", -4906.03, "MELI", 3),
  tx("2026-06-11", "dividend", 15.09, "MSFT"),
]);

describe("misma operación en dos reportes y traspasos internos", () => {
  it("normaliza el ticker de los pares contra el dólar", () => {
    expect(canonSymbol("BTC.USD-PAXOS")).toBe("BTC");
    expect(canonSymbol("eth-usd")).toBe("ETH");
    expect(canonSymbol("BTC/USD")).toBe("BTC");
    expect(canonSymbol("BRK.B")).toBe("BRK.B");
    expect(canonSymbol("MSFT")).toBe("MSFT");
  });

  it("extracto + historial: cada compra queda una sola vez, con la cantidad exacta", () => {
    const m = mergeDocuments([statement(), history()]);
    const buys = m.transactions.filter((t) => t.type === "buy");
    expect(buys.map((t) => `${t.date} ${t.symbol} ${t.amount}`)).toEqual([
      "2026-03-30 MELI -3000.97", "2026-03-30 MSFT -6000.98", "2026-03-30 NU -9003.3", "2026-04-01 BTC -6010.8", "2026-05-11 MELI -4906.03",
    ]);
    expect(buys.find((t) => t.symbol === "MSFT")!.quantity).toBe(16.5862);
    // El aporte y el dividendo, que estaban idénticos en los dos, quedan una vez.
    expect(m.transactions.filter((t) => t.type === "deposit")).toHaveLength(1);
    expect(m.transactions.filter((t) => t.type === "dividend")).toHaveLength(1);
    // El traspaso a la subcuenta de cripto no es aporte ni retiro.
    const internal = m.transactions.filter((t) => t.description?.startsWith("Movimiento interno"));
    expect(internal).toHaveLength(2);
    expect(internal.every((t) => t.type === "other")).toBe(true);
    // El efectivo cierra: aportes − compras + dividendo.
    const cash = m.transactions.reduce((s, t) => s + (t.amount ?? 0), 0);
    expect(cash).toBeCloseTo(30009 - 3000.97 - 6000.98 - 9003.3 - 6010.8 - 4906.03 + 15.09, 2);
    expect(m.holdings.find((h) => h.symbol === "BTC")!.quantity).toBe(0.0876);
  });

  it("el orden de los archivos no cambia el resultado", () => {
    const a = mergeDocuments([statement(), history()]).transactions.map(txKey).sort();
    const b = mergeDocuments([history(), statement()]).transactions.map(txKey).sort();
    expect(b).toEqual(a);
  });

  it("si después se sube el otro reporte, no duplica lo ya guardado", () => {
    const stored = mergeDocuments([statement()]).transactions;
    const later = mergeDocuments([history()]);
    const rec = reconcile(null, new Set(stored.map(txKey)), later, stored);
    // Solo quedan como nuevos los dos tramos del traspaso interno (el extracto no los traía).
    expect(rec.newTransactions.map((t) => t.type)).toEqual(["other", "other"]);
    expect(rec.newTransactions.reduce((s, t) => s + (t.amount ?? 0), 0)).toBeCloseTo(0, 2);
  });

  it("dos compras distintas el mismo día (totales distintos) no se confunden", () => {
    const a = doc("a.pdf", "transactions", [tx("2026-03-30", "buy", -1000, "AAPL", 5)]);
    const b = doc("b.pdf", "transactions", [tx("2026-03-30", "buy", -1000, "AAPL", 5), tx("2026-03-30", "buy", -700, "AAPL", 3)]);
    const m = mergeDocuments([a, b]);
    expect(m.transactions).toHaveLength(2);
  });

  it("un aporte y un retiro de distinto importe no son traspaso interno", () => {
    const r = markInternalTransfers([tx("2026-04-01", "deposit", 5000), tx("2026-04-01", "withdrawal", -1000), tx("2026-04-02", "withdrawal", -5000)]);
    expect(r.pairs).toBe(0);
  });
  it("la comisión informada aparte no impide reconocer la misma operación", () => {
    // El extracto trae la compra sin la comisión (6.000) y el historial con ella (6.010,80, en tres tramos).
    const a = doc("extracto.pdf", "holdings", [tx("2026-04-01", "buy", -6000, "BTC.USD-PAXOS", 0.0876)]);
    const b = doc("historial.pdf", "transactions", [tx("2026-04-01", "buy", -321.73, "BTC", null), tx("2026-04-01", "buy", -1371.39, "BTC", 0.02), tx("2026-04-01", "buy", -4317.68, "BTC", 0.06)]);
    expect(mergeDocuments([a, b]).transactions).toHaveLength(1);
  });

  it("la lectura con IA suma la comisión al importe cuando vino aparte", async () => {
    const { sanitize } = await import("../src/lib/import/ai");
    const r = sanitize({ kind: "transactions", transactions: [
      { date: "2026-04-01", type: "buy", symbol: "BTC", quantity: 0.0876, price: 68493.15, fees: -10.8, amount: -6000, description: "buy" },
      { date: "2026-05-02", type: "sell", symbol: "AAPL", quantity: 10, price: 200, fees: 1, amount: 2000 },
      { date: "2026-03-30", type: "buy", symbol: "MELI", quantity: 1.848, price: 1623.36, fees: 1, amount: -3000.97 },
    ] });
    expect(r.data.transactions.map((t) => t.amount)).toEqual([-6010.8, 1999, -3000.97]);
    expect(r.data.transactions[0].description).toBeNull();
    expect(r.data.transactions[0].fees).toBe(10.8);
  });
});
