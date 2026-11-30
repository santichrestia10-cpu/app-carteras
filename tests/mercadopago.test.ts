/**
 * Lector propio de los reportes de Mercado Pago. Las pruebas con reportes reales usan los
 * PDF de tests/fixtures/private/mercadopago (fuera del repo); si no están, se saltean.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fillReportGaps, isMercadoPagoReport, readMercadoPagoReport, UNDETAILED_IN } from "../src/lib/import/mercadoPago";
import { mergeDocuments, parseDocument } from "../src/lib/import/pipeline";
import { normalizeWallet } from "../src/lib/import/wallet";
import { settle } from "../src/lib/import/settle";
import { buildState } from "../src/lib/portfolio";
import type { ParsedDocument } from "../src/lib/model";

const quarter = (start: string, end: string, balance: number, yieldTotal: number, rows: string) => `1/7
REPORTE DE TENENCIA Y RENDIMIENTOS EN
PESOS TRIMESTRAL
SALDO EN PESOS
Período: Desde el ${start} hasta el ${end}
TENENCIAS
Dinero disponible: $ ${balance.toLocaleString("es-AR", { minimumFractionDigits: 2 })}
RENDIMIENTOS ACUMULADOS
De tu dinero invertido: $ ${yieldTotal.toLocaleString("es-AR", { minimumFractionDigits: 2 })}
DETALLE DE MOVIMIENTOS DEL PERIODO
${rows}
La información sobre tus saldos y movimientos de cuenta es provista por MercadoLibre S.R.L.`;

describe("reporte de Mercado Pago (lector propio)", () => {
  it("lee período, saldo, rendimiento y filas con cuotapartes", () => {
    const text = quarter("1 de Abril", "30 de Junio de 2026", 18927.98, 25072.3, `06-04-2026 Rescate 1.193,34 $ 23,63 $ 28.200,00
06-04-2026 Rendimientos obtenidos $ 2.557,92
08-04-2026 Suscripción 3.564,17 $ 23,66 $ 84.320,71`);
    expect(isMercadoPagoReport(text)).toBe(true);
    const d = readMercadoPagoReport(text, "q2.pdf")!;
    expect(d.period).toMatchObject({ start: "2026-04-01", end: "2026-06-30", balance: 18927.98, yieldTotal: 25072.3, detailed: true });
    expect(d.method).toBe("tabular");
    expect(d.data.transactions).toEqual([
      expect.objectContaining({ date: "2026-04-06", type: "withdrawal", quantity: 1193.34, price: 23.63, amount: -28200 }),
      expect.objectContaining({ date: "2026-04-06", type: "interest", amount: 2557.92 }),
      expect.objectContaining({ date: "2026-04-08", type: "deposit", quantity: 3564.17, amount: 84320.71 }),
    ]);
    // Sin avisos por archivo (se explica una sola vez al combinar, y solo si no cierra).
    expect(d.warnings).toEqual([]);
  });

  it("no toma reportes de otros lados", () => {
    expect(readMercadoPagoReport("Resumen de cuenta Banco X desde el 1 de enero hasta el 31 de marzo de 2026", "x.pdf")).toBeNull();
  });

  it("completa lo que el reporte no detalla con el saldo del período anterior", () => {
    const q1 = readMercadoPagoReport(quarter("1 de Enero", "31 de Marzo de 2026", 1000, 10, `05-01-2026 Suscripción 10,00 $ 10,00 $ 100,00`), "q1.pdf")!;
    const q2 = readMercadoPagoReport(quarter("1 de Abril", "30 de Junio de 2026", 1500, 20, `06-04-2026 Rescate 10,00 $ 11,00 $ 110,00`), "q2.pdf")!;
    const notes = fillReportGaps([q2, q1]);
    // Q1 no tiene anterior: el saldo de partida y lo no detallado entran juntos (1000 − 100 − 10 = 890).
    expect(q1.data.transactions[0]).toMatchObject({ date: "2026-01-01", type: "deposit", amount: 890 });
    // Q2: 1000 − 110 + 20 = 910; faltan 590 de ingresos.
    expect(q2.data.transactions[0]).toMatchObject({ date: "2026-04-01", type: "deposit", amount: 590, description: UNDETAILED_IN, price: 11 });
    // Un solo aviso con lo completado, y otro para el saldo inicial.
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(/2\.º trim\. 2026: \+\$ 590,00 de ingresos/);
  });

  it("si un trimestre ya cierra no agrega nada, y usa saldos de cargas anteriores", () => {
    const q2 = readMercadoPagoReport(quarter("1 de Abril", "30 de Junio de 2026", 1500, 20, `06-04-2026 Suscripción 40,00 $ 12,00 $ 480,00`), "q2.pdf")!;
    expect(fillReportGaps([q2], [{ end: "2026-03-31", balance: 1000 }])).toEqual([]);
    expect(q2.data.transactions).toHaveLength(1);
  });
});

const DIR = "tests/fixtures/private/mercadopago";
const real = existsSync(DIR) && readdirSync(DIR).some((f) => f.endsWith(".pdf"));

describe.skipIf(!real)("reportes reales de Mercado Pago (2024 a 2026)", () => {
  it("se leen sin IA y la cuenta cierra con el saldo de cada trimestre", async () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".pdf"));
    const docs: ParsedDocument[] = [];
    for (const f of files) {
      const buf = readFileSync(`${DIR}/${f}`);
      docs.push(await parseDocument({ name: f, type: "application/pdf", buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }));
    }
    expect(docs.every((d) => d.method === "tabular" && d.period)).toBe(true);
    fillReportGaps(docs);
    // Cada trimestre: saldo anterior + entradas − salidas + rendimiento = saldo final.
    const q = docs.filter((d) => d.period!.detailed).sort((a, b) => a.period!.start.localeCompare(b.period!.start));
    // Se arranca de cero: el saldo de fin de 2024 (reporte anual) entra como saldo inicial.
    let balance = 0;
    for (const d of q) {
      const flows = d.data.transactions.filter((t) => t.type !== "interest").reduce((s, t) => s + (t.amount ?? 0), 0);
      balance += flows + (d.period!.yieldTotal ?? 0);
      expect(Math.abs(balance - d.period!.balance)).toBeLessThan(1);
    }
    const wallet = normalizeWallet(docs)!;
    expect(wallet.symbol).toBe("MERCADO FONDO");
    const batch = mergeDocuments(docs);
    const { rec } = settle({ batch, wallet, prev: null, keys: new Set(), stored: [], history: [] });
    expect(rec.issues.filter((i) => i.kind === "balance_gap" || i.kind === "oversold")).toEqual([]);
    // El corte es el último saldo informado.
    expect(batch.asOf).toBe("2026-09-30");
    expect(batch.holdings).toEqual([expect.objectContaining({ symbol: "MERCADO FONDO", marketValue: 97527.84 })]);
    // Lo aportado neto (entradas − salidas) más lo que rindió da el saldo: el resultado ya no se infla.
    const aportes = batch.transactions.filter((t) => t.type === "deposit" || t.type === "withdrawal").reduce((s, t) => s + (t.amount ?? 0), 0);
    const rendimientos = q.reduce((s, d) => s + (d.period!.yieldTotal ?? 0), 0);
    expect(Math.abs(aportes + rendimientos - 97527.84)).toBeLessThan(1);
  });
});
