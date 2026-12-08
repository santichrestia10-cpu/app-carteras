import { describe, expect, it } from "vitest";
import { selfCheck } from "../src/lib/import/check";
import type { ParsedDocument, Transaction } from "../src/lib/model";

const tx = (date: string, type: Transaction["type"], symbol: string | null, quantity: number | null, amount: number, currency = "ARS"): Transaction =>
  ({ date, type, symbol, quantity, price: null, fees: null, amount, currency, description: null });

function doc(transactions: Transaction[], holdings: ParsedDocument["data"]["holdings"]): ParsedDocument {
  return { fileName: "x.pdf", kind: "holdings", method: "ai", warnings: [], data: { platform: "Inviu", accountName: null, currency: "ARS", asOf: "2026-12-07", holdings, transactions, cash: null, fx: null } };
}

/** Un historial sano: aportes, compras pagadas con ese dinero, y tenencias que coinciden. */
function healthy(): Transaction[] {
  const list: Transaction[] = [tx("2024-01-02", "deposit", null, null, 1_000_000)];
  for (let i = 0; i < 25; i++) list.push(tx(`2024-02-${String(1 + (i % 27)).padStart(2, "0")}`, "buy", "GOOGL", 2, -20_000));
  for (let i = 0; i < 20; i++) list.push(tx(`2024-03-${String(1 + i).padStart(2, "0")}`, "dividend", "GOOGL", null, 100));
  return list;
}

describe("control de consistencia de una lectura con IA", () => {
  it("no dice nada cuando todo cierra", () => {
    expect(selfCheck(doc(healthy(), [{ symbol: "GOOGL", assetType: "stock", quantity: 50 }]))).toEqual([]);
  });

  it("avisa cuando las compras se contaron dos veces (el doble en todos los activos)", () => {
    const twice = [...healthy(), ...healthy().filter((t) => t.type === "buy")];
    const w = selfCheck(doc(twice, [{ symbol: "GOOGL", assetType: "stock", quantity: 50 }]));
    expect(w.some((x) => /^Revisá:.*GOOGL \(tenencia 50, movimientos 100\)/.test(x))).toBe(true);
  });

  it("avisa cuando quedan activos abiertos que no figuran en las tenencias", () => {
    const list = healthy();
    for (const s of ["MELI", "AVGO", "BRKB"]) list.push(tx("2024-04-01", "buy", s, 10, -10_000));
    const w = selfCheck(doc(list, [{ symbol: "GOOGL", assetType: "stock", quantity: 50 }]));
    expect(w.some((x) => /3 activos quedan con unidades/.test(x))).toBe(true);
  });

  it("avisa cuando el efectivo termina en rojo", () => {
    const list = healthy().map((t) => (t.type === "deposit" ? { ...t, amount: 100_000 } : t));
    const w = selfCheck(doc(list, [{ symbol: "GOOGL", assetType: "stock", quantity: 50 }]));
    expect(w.some((x) => /efectivo en pesos termina en -/.test(x))).toBe(true);
  });

  it("no opina sobre documentos cortos (una captura, un extracto chico)", () => {
    expect(selfCheck(doc(healthy().slice(0, 10), [{ symbol: "GOOGL", assetType: "stock", quantity: 1 }]))).toEqual([]);
  });

  it("una tenencia sin compras en el historial no es un error (es anterior al historial)", () => {
    expect(selfCheck(doc(healthy(), [{ symbol: "GOOGL", assetType: "stock", quantity: 50 }, { symbol: "MSFT", assetType: "stock", quantity: 10 }]))).toEqual([]);
  });
});
