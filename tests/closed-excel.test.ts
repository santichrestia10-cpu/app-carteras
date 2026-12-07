import { describe, expect, it } from "vitest";
import { closedPositions } from "../src/lib/closed";
import { closedWorkbook } from "../src/lib/closedExcel";
import { salesForTax } from "../src/lib/tax";
import type { Transaction } from "../src/lib/model";

const tx = (date: string, type: Transaction["type"], symbol: string | null, extra: Partial<Transaction> = {}): Transaction =>
  ({ date, type, symbol, quantity: null, price: null, fees: null, amount: null, currency: "USD", description: null, ...extra });

describe("Excel de posiciones cerradas", () => {
  it("tres hojas con los datos", async () => {
    const transactions = [
      tx("2025-01-10", "buy", "AAPL", { quantity: 10, price: 100, amount: -1000 }),
      tx("2026-06-01", "sell", "AAPL", { quantity: 10, price: 150, amount: 1500 }),
      tx("2026-06-01", "sell", "NVDA", { quantity: 10, price: 90, amount: 900 }),
    ];
    const r = closedPositions({ transactions, snapshots: [], openSymbols: new Set() });
    const ctx = { baseCurrency: "USD", platform: "Pershing" };
    const taxSales = salesForTax(r.closed, r.openRealized, () => ({ assetType: "stock", currency: "USD" }), ctx);
    const wb = closedWorkbook({ portfolioName: "Test", cur: "USD", benchmark: "SPY", year: null, profile: "persona_ar", all: r.closed, openRealized: r.openRealized, taxSales, meta: r.meta });
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Posiciones cerradas", "Ventas", "Impuesto estimado"]);
    const s1 = wb.getWorksheet("Posiciones cerradas")!;
    expect(s1.rowCount).toBe(4); // encabezado, 2 posiciones, total
    expect(s1.getRow(2).getCell("symbol").value).toBe("AAPL");
    expect(s1.getRow(2).getCell("result").value).toBe(500);
    expect(String(s1.getRow(3).getCell("note").value)).toMatch(/Costo desconocido/);
    const s2 = wb.getWorksheet("Ventas")!;
    expect(s2.rowCount).toBe(3);
    const s3 = wb.getWorksheet("Impuesto estimado")!;
    const rows = s3.getSheetValues().flat().map(String);
    expect(rows.some((v) => v.includes("Año 2026"))).toBe(true);
    expect(rows.some((v) => v === "75")).toBe(true); // 15 % de 500
    const buf = await wb.xlsx.writeBuffer();
    expect(buf.byteLength).toBeGreaterThan(5000);
  });
});
