/** Flujo de la cuenta: entradas y salidas por mes, sin contar el saldo inicial. */
import { describe, expect, it } from "vitest";
import { compare, isWalletAccount, monthlyFlow } from "../src/lib/cashflow";
import type { Transaction } from "../src/lib/model";

const tx = (date: string, type: "deposit" | "withdrawal", amount: number, description: string): Transaction =>
  ({ date, type, symbol: null, quantity: null, price: null, amount, fees: null, currency: "ARS", description });
const TXS = [
  tx("2026-01-01", "deposit", 50, "Saldo inicial (ARS 75.000,00 · 1.500,00 por USD)"),
  tx("2026-01-05", "deposit", 100, "Ingreso al fondo (ARS 150.000,00 · 1.500,00 por USD)"),
  tx("2026-01-20", "withdrawal", -60, "Retiro del fondo (ARS 90.000,00 · 1.500,00 por USD)"),
  tx("2026-03-01", "deposit", 20, "Ingreso al fondo (no detallado en el reporte) (ARS 30.000,00 · 1.500,00 por USD)"),
  tx("2026-03-10", "withdrawal", -80, "Retiro del fondo (ARS 120.000,00 · 1.500,00 por USD)"),
];

describe("flujo de la cuenta", () => {
  it("reconoce una cuenta de billetera", () => {
    expect(isWalletAccount(TXS)).toBe(true);
    expect(isWalletAccount([tx("2026-01-05", "deposit", 100, "Transferencia")])).toBe(false);
  });

  it("suma por mes en las dos monedas, completa meses vacíos y no cuenta el saldo inicial", () => {
    const f = monthlyFlow(TXS);
    expect(f.origCurrency).toBe("ARS");
    expect(f.months.map((m) => m.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(f.months[0]).toMatchObject({ inflow: 100, outflow: 60, inflowOrig: 150000, outflowOrig: 90000, undetailed: 0 });
    expect(f.months[1]).toMatchObject({ inflow: 0, outflow: 0 });
    expect(f.months[2]).toMatchObject({ inflow: 20, outflow: 80, undetailed: 20 });
  });

  it("compara el último mes con el anterior y con el promedio de meses completos", () => {
    const c = compare(monthlyFlow(TXS).months, (m) => m.outflow)!;
    expect(c.value).toBe(80);
    expect(c.prev).toBe(0);
    expect(c.vsPrev).toBeNull(); // contra cero no hay porcentaje
    expect(c.avg).toBe(30); // enero (60) y febrero (0)
    expect(c.vsAvg).toBeCloseTo(80 / 30 - 1);
  });
});
