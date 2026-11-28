import { describe, expect, it } from "vitest";
import { mergeDocuments } from "../src/lib/import/pipeline";
import { detectWallet, dropMirroredCash, normalizeWallet } from "../src/lib/import/wallet";
import { buildState } from "../src/lib/portfolio";
import { continuityIssues, describeIssue, reconcile } from "../src/lib/reconcile";
import { settle } from "../src/lib/import/settle";
import { txKey } from "../src/lib/keys";
import type { HistoryPoint, Holding, ParsedDocument, Transaction } from "../src/lib/model";

const FUND = "MERCADO FONDO";
const doc = (fileName: string, kind: ParsedDocument["kind"], asOf: string, transactions: Transaction[], holdings: Holding[] = [], cash: number | null = null): ParsedDocument =>
  ({ fileName, kind, method: "ai", warnings: [], data: { platform: "Mercado Pago", currency: "ARS", asOf, holdings, transactions, cash } });
const row = (date: string, type: Transaction["type"], description: string, amount: number, quantity: number | null = null, symbol: string | null = null): Transaction =>
  ({ date, type, description, amount, quantity, symbol, currency: "ARS" });

/** Carta de saldos del cierre anterior: 1.000 cuotapartes a $20 y el mismo dinero como "disponible". */
const letter = () => doc("final_balance_cierre.pdf", "holdings", "2025-12-31", [], [{ symbol: "Mercado Fondo", assetType: "fund", quantity: 1000, price: 20, marketValue: 20000, currency: "ARS" }], 19800);

/** Primer trimestre, leído como aportes y retiros (así lo interpretó la IA en un archivo). */
const q1 = () => doc("final_balance_t1.pdf", "statement", "2026-03-31", [
  row("2026-01-02", "interest", "Rendimientos obtenidos", 40),
  row("2026-01-02", "withdrawal", "Rescate de fondo", -2000, 99.5),
  row("2026-01-10", "deposit", "Suscripción a fondo", 10000, 495.05),
  row("2026-01-12", "interest", "Rendimientos obtenidos", 55),
  row("2026-01-15", "withdrawal", "Rescate de fondo", -1500, 74.07),
  row("2026-01-15", "withdrawal", "Rescate de fondo", -1500, 74.07),
], [{ symbol: "ARS", name: "Dinero disponible", assetType: "cash", quantity: 25300, marketValue: 25300, currency: "ARS" }]);

/** Los mismos movimientos en un reporte anual, leídos como compras y ventas. */
const year = () => doc("final_balance_anual.pdf", "statement", "2026-03-31", [
  row("2026-01-02", "interest", "Rendimientos obtenidos", 40),
  row("2026-01-02", "sell", "Rescate de cuotapartes", 2000, 99.5, FUND),
  row("2026-01-10", "buy", "Suscripción de cuotapartes", -10000, 495.05, FUND),
  row("2026-01-12", "interest", "Rendimientos obtenidos", 55),
  row("2026-01-15", "sell", "Rescate de cuotapartes", 1500, 74.07, FUND),
  row("2026-01-15", "sell", "Rescate de cuotapartes", 1500, 74.07, FUND),
], [], 25300);

/** Segundo trimestre al que le falta el ingreso del primer día (500 cuotapartes). */
const q2 = () => doc("final_balance_t2.pdf", "statement", "2026-06-30", [
  row("2026-04-06", "sell", "Rescate de cuotapartes", 5000, 240),
  row("2026-05-04", "buy", "Suscripción de cuotapartes", -8000, 380),
], [], (1247.41 - 240 + 380 + 500) * (8000 / 380));

/** Lo mismo que hace la app al combinar una carga en una cartera vacía. */
const run = (docs: ParsedDocument[]) => {
  dropMirroredCash(docs);
  const wallet = normalizeWallet(docs);
  const batch = mergeDocuments(docs);
  const history: HistoryPoint[] = [];
  const { rec, notes } = settle({ batch, wallet, prev: null, keys: new Set(), stored: [], history });
  return { wallet, batch, issues: rec.issues, docs, notes, history, fresh: rec.newTransactions };
};
const count = (txs: Transaction[], type: Transaction["type"]) => txs.filter((t) => t.type === type).length;

describe("billetera con todo en un fondo (Mercado Pago)", () => {
  it("se reconoce por sus filas y usa el fondo de la carta de saldos", () => {
    expect(detectWallet([letter(), q1()])).toBe(FUND);
    // Sin carta de saldos ni nombre del fondo en las filas, se usa un nombre genérico.
    expect(detectWallet([doc("t.pdf", "statement", "2026-06-30", [...q2().data.transactions, row("2026-06-01", "sell", "Rescate de cuotapartes", 100, 5)])])).toBe("FONDO");
    // Dos operaciones sueltas de un fondo no alcanzan para tratar la cuenta como billetera.
    expect(detectWallet([q2()])).toBeNull();
    // Un broker común (compras de varios activos) no es una billetera.
    expect(detectWallet([doc("x.pdf", "transactions", "2026-03-31", [row("2026-01-02", "buy", "Compra MELI", -3000, 2, "MELI"), row("2026-01-03", "buy", "Suscripción FCI", -100, 5, "FCI1"), row("2026-01-04", "sell", "Rescate FCI", 100, 5, "FCI1"), row("2026-01-05", "buy", "Compra NU", -900, 60, "NU"), row("2026-01-06", "sell", "Rescate FCI", 100, 5, "FCI1")])])).toBeNull();
  });

  it("lleva suscripciones y rescates a una sola forma, sin los rendimientos diarios", () => {
    const { batch, issues, docs, history, fresh } = run([letter(), q1()]);
    expect(count(batch.transactions, "interest")).toBe(0);
    // El saldo de la carta entra como aporte inicial, más el ingreso del trimestre.
    expect(count(batch.transactions, "deposit")).toBe(2);
    expect(count(batch.transactions, "buy")).toBe(2);
    expect(batch.transactions[0]).toMatchObject({ date: "2025-12-31", type: "deposit", amount: 20000, description: "Saldo inicial" });
    // Dos rescates iguales el mismo día son dos pagos distintos: se conservan los dos.
    expect(count(batch.transactions, "sell")).toBe(3);
    expect(count(batch.transactions, "withdrawal")).toBe(3);
    const buy = batch.transactions.find((t) => t.type === "buy" && t.date === "2026-01-10")!;
    expect(buy).toMatchObject({ symbol: FUND, quantity: 495.05, amount: -10000 });
    // Cada operación entra y sale por el mismo importe: el efectivo de la cartera queda en cero.
    expect(batch.transactions.reduce((s, t) => s + (t.amount ?? 0), 0)).toBeCloseTo(0, 6);
    expect(docs[1].warnings.join(" ")).toMatch(/Rendimientos diarios \(2 líneas/);
    expect(issues).toEqual([]);
    expect(fresh).toHaveLength(batch.transactions.length);
    // El corte es el último saldo que informa el documento; la carta queda como historial.
    expect(batch.asOf).toBe("2026-03-31");
    expect(batch.holdings).toHaveLength(1);
    expect(batch.holdings[0]).toMatchObject({ symbol: FUND, assetType: "fund" });
    expect(batch.holdings[0].marketValue).toBeCloseTo(25300, 0);
    expect(batch.cash).toBe(0);
    expect(history).toEqual([{ asOf: "2025-12-31", total: 20000, cash: 0 }]);
    // Sin corte, los movimientos solos reconstruyen la misma posición.
    const st = buildState(null, batch.transactions);
    expect(st.positions[0].quantity).toBeCloseTo(1000 - 99.5 + 495.05 - 74.07 * 2, 6);
    expect(st.cash).toBeCloseTo(0, 6);
    // Costo: saldo inicial + ingreso − lo rescatado al costo promedio.
    expect(batch.holdings[0].costBasis).toBeCloseTo(st.positions[0].costBasis!, 6);
  });

  it("un reporte anual y uno trimestral que se pisan dan lo mismo que uno solo", () => {
    const solo = run([letter(), q1()]).batch.transactions;
    const mixed = run([letter(), year(), q1()]).batch.transactions;
    expect(mixed.map(txKey)).toEqual(solo.map(txKey));
    expect(run([letter(), q1(), year()]).batch.transactions.map(txKey)).toEqual(solo.map(txKey));
  });

  it("avisa cuando los movimientos no cierran con el saldo del documento", () => {
    const { issues } = run([letter(), q1(), q2()]);
    expect(issues).toHaveLength(1);
    const gap = issues[0] as Extract<(typeof issues)[number], { kind: "balance_gap" }>;
    expect(gap).toMatchObject({ kind: "balance_gap", since: "2026-03-31", date: "2026-06-30" });
    expect(gap.found - gap.expected).toBeCloseTo(500, 0);
    expect(gap.amount).toBeCloseTo(500 * (8000 / 380), -1);
    expect(describeIssue(gap)).toMatch(/faltan ingresos por unos .* entre el 31\/03\/2026 y el 30\/06\/2026/);
  });

  it("una fila leída dos veces que impide cerrar con el saldo se descarta sola", () => {
    const dup = q1();
    dup.data.transactions.push(row("2026-01-10", "deposit", "Suscripción a fondo", 10000, 495.05));
    const { batch, issues, notes } = run([letter(), dup]);
    expect(issues).toEqual([]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/operación repetida del 10\/01\/2026/);
    expect(count(batch.transactions, "buy")).toBe(2);
    expect(count(batch.transactions, "deposit")).toBe(2);
    // Los dos rescates iguales del 15/01 siguen: con ellos sí cierra.
    expect(count(batch.transactions, "sell")).toBe(3);
  });

  it("la carta de saldos sola no duplica el dinero disponible", () => {
    const d = doc("final_balance_cierre.pdf", "holdings", "2025-12-31", [], [
      { symbol: "Mercado Fondo", assetType: "fund", quantity: 1000, price: 20, marketValue: 20000, currency: "ARS" },
      { symbol: "ARS", name: "Dinero disponible", assetType: "cash", quantity: 19800, marketValue: 19800, currency: "ARS" },
    ]);
    const { batch } = run([d]);
    expect(batch.holdings.map((h) => h.symbol)).toEqual(["Mercado Fondo"]);
  });
});

describe("controles de continuidad", () => {
  const start = { asOf: "2025-12-31", holdings: [{ symbol: "AAA", assetType: "stock" as const, quantity: 10, price: 5 }] };

  it("vender más de lo que había se avisa una sola vez por activo", () => {
    const txs = [row("2026-01-05", "sell", "Venta AAA", 60, 12, "AAA"), row("2026-01-09", "sell", "Venta AAA", 25, 5, "AAA"), row("2026-02-01", "buy", "Compra AAA", -50, 10, "AAA")];
    const issues = continuityIssues(start, txs);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: "oversold", symbol: "AAA", from: "2026-01-05", to: "2026-01-09", count: 2 });
    expect((issues[0] as { quantity: number }).quantity).toBeCloseTo(7, 6);
  });

  it("compra y venta el mismo día: primero cuenta la compra", () => {
    const txs = [row("2026-01-05", "sell", "Venta AAA", 100, 20, "AAA"), row("2026-01-05", "buy", "Compra AAA", -50, 10, "AAA")];
    expect(continuityIssues(start, txs)).toEqual([]);
    const st = buildState(start, txs);
    expect(st.positions).toHaveLength(0);
  });

  it("sin punto de partida no se puede controlar", () => {
    expect(continuityIssues(null, [row("2026-01-05", "sell", "Venta AAA", 60, 12, "AAA")])).toEqual([]);
  });
});

describe("movimientos idénticos el mismo día", () => {
  const two = [row("2026-01-15", "withdrawal", "Retiro del fondo", -1500), row("2026-01-15", "withdrawal", "Retiro del fondo", -1500)];
  const batch = { currency: "USD", asOf: null, holdings: [], transactions: two, cash: null };

  it("la primera vez se cargan los dos", () => {
    expect(reconcile(null, new Set(), batch).newTransactions).toHaveLength(2);
  });
  it("si ya están guardados los dos, no se repiten", () => {
    const k = txKey(two[0]);
    const r = reconcile(null, new Set([k, `${k}#2`]), batch);
    expect(r.newTransactions).toHaveLength(0);
    expect(r.duplicates).toBe(2);
  });
  it("si había uno guardado, entra solo el que falta", () => {
    const r = reconcile(null, new Set([txKey(two[0])]), batch);
    expect(r.newTransactions).toHaveLength(1);
    expect(r.duplicates).toBe(1);
  });
});
