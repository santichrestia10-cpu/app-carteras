/** Bancos y billeteras con historia corta: lo que ya había no se cuenta como ganancia. */
import { describe, expect, it } from "vitest";
import { dropCurrencyMisreads } from "../src/lib/import/dedupe";
import { impliedOpening, isBankLike, OPENING_IMPLIED, settle } from "../src/lib/import/settle";
import type { CanonicalImport, Transaction } from "../src/lib/model";

const tx = (date: string, type: Transaction["type"], amount: number, extra: Partial<Transaction> = {}): Transaction =>
  ({ date, type, symbol: null, quantity: null, price: null, amount, fees: null, currency: "USD", description: null, ...extra });
const batch = (over: Partial<CanonicalImport> = {}): CanonicalImport => ({
  platform: "Brubank", accountName: null, currency: "USD", asOf: "2026-11-27", fx: null, cash: 0,
  holdings: [{ symbol: "FONDOS", name: null, assetType: "fund", quantity: 1586.52, price: null, marketValue: 1586.52, costBasis: null, currency: "USD" }],
  transactions: [
    tx("2026-09-01", "deposit", 300), tx("2026-09-10", "withdrawal", -250),
    tx("2026-11-19", "deposit", 121), tx("2026-11-19", "buy", -121, { symbol: "FONDOS", quantity: 121, price: 1 }),
    tx("2026-11-20", "interest", 4),
  ],
  ...over,
});

describe("saldo inicial implícito (bancos y billeteras)", () => {
  it("reconoce bancos y billeteras por la plataforma", () => {
    expect(isBankLike("Brubank")).toBe(true);
    expect(isBankLike("Banco")).toBe(true);
    expect(isBankLike("Mercado Pago")).toBe(true);
    expect(isBankLike("Pershing")).toBe(false);
  });

  it("lo que vale el corte y no explican los movimientos entra como saldo inicial, el día antes del primero", () => {
    const open = impliedOpening(batch())!;
    // Reproducir: efectivo 300 − 250 + 121 − 121 + 4 = 54, más 121 cuotas del fondo a 1 = 175. Corte: 1.586,52.
    expect(open).toMatchObject({ date: "2026-08-31", type: "deposit", description: OPENING_IMPLIED });
    expect(open.amount).toBeCloseTo(1586.52 - 175, 2);
  });

  it("al confirmar la primera carga, el resultado vs aportes queda en lo que de verdad se ganó", () => {
    const b = batch();
    const { notes } = settle({ batch: b, wallet: null, prev: null, keys: new Set(), stored: [], history: [], platform: "Banco" });
    const aportes = b.transactions.filter((t) => t.type === "deposit" || t.type === "withdrawal").reduce((s, t) => s + (t.amount ?? 0), 0);
    expect(1586.52 - aportes).toBeCloseTo(4, 2); // solo el interés cobrado
    expect(notes.at(-1)).toMatch(/entran como saldo inicial al 31\/08\/2026/);
  });

  it("no se aplica a brokers, ni si ya hay datos en la cartera, ni si ya hay saldo inicial", () => {
    expect(settle({ batch: batch({ platform: "Pershing" }), wallet: null, prev: null, keys: new Set(), stored: [], history: [], platform: "Pershing" }).notes).toEqual([]);
    expect(settle({ batch: batch(), wallet: null, prev: null, keys: new Set(), stored: [tx("2026-01-01", "deposit", 10)], history: [], platform: "Banco" }).notes).toEqual([]);
    expect(impliedOpening(batch({ transactions: [tx("2026-09-01", "deposit", 1586.52, { description: "Saldo inicial" })] }))).toBeNull();
  });
});

describe("movimiento en pesos leído como dólares", () => {
  const doc = (fileName: string, currency: string, transactions: Transaction[]) => ({ fileName, data: { currency, transactions } });

  it("si coincide con uno en pesos de otro documento, se cuenta una vez y en pesos", () => {
    const estado = doc("estado.pdf", "ARS", [tx("2026-11-13", "withdrawal", -190000, { currency: "ARS" })]);
    const captura = doc("captura.jpeg", "USD", [tx("2026-11-13", "withdrawal", -190000, { currency: "USD" })]);
    const notes = dropCurrencyMisreads([estado, captura]);
    expect(captura.data.transactions).toEqual([]);
    expect(estado.data.transactions).toHaveLength(1);
    expect(notes[0]).toMatch(/se leyó como US\$ 190\.000/);
  });

  it("no toca dólares que no coinciden con nada en pesos", () => {
    const estado = doc("estado.pdf", "ARS", [tx("2026-11-13", "withdrawal", -190000, { currency: "ARS" })]);
    const captura = doc("captura.jpeg", "USD", [tx("2026-11-13", "withdrawal", -500, { currency: "USD" })]);
    expect(dropCurrencyMisreads([estado, captura])).toEqual([]);
    expect(captura.data.transactions).toHaveLength(1);
  });
});
