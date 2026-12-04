/** Historial de transacciones de Binance: lector propio. */
import { existsSync, readFileSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { readBinanceLedger, readBinanceStatement } from "../src/lib/import/binance";
import { mergeDocuments, parseDocument } from "../src/lib/import/pipeline";
import { settle } from "../src/lib/import/settle";
import { findGuide } from "../src/lib/platformGuides";

const CSV = `"User_ID","UTC_Time","Account","Operation","Coin","Change","Remark"
"123","2026-01-05 10:00:00","Funding","P2P Trading","USDT","1000",""
"123","2026-01-05 10:05:00","Funding","Transfer Between Main and Funding Wallet","USDT","-1000",""
"123","2026-01-05 10:05:00","Spot","Transfer Between Main and Funding Wallet","USDT","1000",""
"123","2026-01-06 12:00:00","Spot","Transaction Buy","BTC","0.01",""
"123","2026-01-06 12:00:00","Spot","Transaction Spend","USDT","-950",""
"123","2026-01-06 12:00:00","Spot","Transaction Fee","BTC","-0.00001",""
"123","2026-01-07 09:00:00","Spot","Simple Earn Flexible Subscription","USDT","-50",""
"123","2026-01-07 09:00:00","Earn","Simple Earn Flexible Subscription","USDT","50",""
"123","2026-02-01 00:00:00","Earn","Simple Earn Flexible Interest","USDT","0.25",""
"123","2026-02-10 15:00:00","Spot","Transaction Sold","BTC","-0.004",""
"123","2026-02-10 15:00:00","Spot","Transaction Revenue","USDT","420",""
"123","2026-02-11 15:00:00","Spot","Binance Convert","BTC","-0.001",""
"123","2026-02-11 15:00:00","Spot","Binance Convert","ETH","0.03",""
"123","2026-02-12 08:00:00","Spot","Staking Rewards","ETH","0.0001",""
"123","2026-03-01 18:00:00","Spot","Withdraw","USDT","-300",""
"123","2026-03-02 18:00:00","Spot","Futures Weird Thing","USDT","-1",""`;
const sheet = (csv: string) => [{ name: "h", rows: csv.split("\n").map((l) => l.split(",").map((c) => c.replace(/"/g, ""))) }];

describe("historial de Binance", () => {
  it("convierte el libro mayor en aportes, compras, ventas, canjes y rendimientos", () => {
    const d = readBinanceLedger(sheet(CSV), "hist.csv")!;
    expect(d).toMatchObject({ kind: "transactions", method: "tabular", data: { platform: "Binance", currency: "USD", asOf: "2026-03-01" } });
    const t = d.data.transactions;
    expect(t.find((x) => x.type === "deposit")).toMatchObject({ date: "2026-01-05", amount: 1000, currency: "USD" });
    // Compra: la comisión en BTC se descuenta de lo recibido.
    expect(t.find((x) => x.type === "buy")).toMatchObject({ symbol: "BTC", amount: -950 });
    expect(t.find((x) => x.type === "buy")!.quantity).toBeCloseTo(0.00999, 8);
    expect(t.find((x) => x.type === "sell")).toMatchObject({ symbol: "BTC", quantity: 0.004, amount: 420 });
    expect(t.find((x) => x.type === "interest")).toMatchObject({ amount: 0.25 });
    expect(t.filter((x) => x.description?.startsWith("Canje"))).toHaveLength(2);
    expect(t.find((x) => x.description === "Rendimiento en ETH (Binance)")).toMatchObject({ type: "transfer_in", quantity: 0.0001 });
    expect(t.find((x) => x.type === "withdrawal")).toMatchObject({ amount: -300 });
    // Los pases entre cuentas propias y las suscripciones a Earn no se cargan.
    expect(t.some((x) => /transfer between|subscription/i.test(x.description ?? ""))).toBe(false);
    expect(d.warnings.join(" ")).toMatch(/1 canje entre criptomonedas/);
    expect(d.warnings.join(" ")).toMatch(/futures weird thing \(1\)/);
  });

  it("no toma otras planillas", () => {
    expect(readBinanceLedger(sheet("Fecha,Concepto,Importe\n2026-01-01,Algo,10"), "x.csv")).toBeNull();
  });

  it("lee el ZIP tal como lo descarga Binance", async () => {
    const zip = zipSync({ "transaction_history.csv": strToU8(CSV) });
    const d = await parseDocument({ name: "binance.zip", type: "application/zip", buffer: zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer });
    expect(d.method).toBe("tabular");
    expect(d.data.platform).toBe("Binance");
    expect(d.data.transactions.length).toBeGreaterThan(5);
  });

  it("tiene su guía de carga", () => {
    const g = findGuide("binance")!;
    expect(g.files.map((f) => f.role)).toEqual(["holdings", "history"]);
    expect(g.files[0].required).toBe(true);
  });
});

// Formato real del Excel en castellano: filas de datos personales arriba, columnas corridas y
// Convert con cada punta en un segundo distinto.
const ES = [
  [null, null, "Historial de transacciones"],
  [null, null, "Id. de usuario", "1", null, "Periodo(UTC--3)", "2025-01-01 to 2026-12-01"],
  [],
  [null, null, "ID de usuario", "Tiempo", null, "Cuenta", "Operación", null, "Moneda", "Cambio", null, "Observación"],
  [null, null, "1", "2025-01-01 21:56:48", null, "Spot", "Simple Earn Flexible Interest", null, "BNB", "0.00000212", null, "Binance Earn"],
  [null, null, "1", "2025-01-02 21:56:34", null, "Spot", "Simple Earn Flexible Interest", null, "BNB", "0.00000210", null, "Binance Earn"],
  [null, null, "1", "2025-01-02 21:22:48", null, "Spot", "HODLer Airdrops Distribution", null, "BIO", "0.86", null, "Binance Launchpool"],
  [null, null, "1", "2025-01-20 12:03:11", null, "Spot", "Binance Convert", null, "USDT", "0.28", null, ""],
  [null, null, "1", "2025-01-20 12:03:12", null, "Spot", "Binance Convert", null, "BIO", "-0.86", null, ""],
  [null, null, "1", "2025-01-20 12:03:39", null, "Spot", "Binance Convert", null, "USDT", "0.40", null, ""],
  [null, null, "1", "2025-01-20 12:03:40", null, "Spot", "Binance Convert", null, "VANA", "-0.04", null, ""],
  [null, null, "1", "2025-10-13 08:26:44", null, "Funding", "P2P Trading", null, "USDT", "202.8", null, "228"],
  [null, null, "1", "2025-10-13 08:43:57", null, "Spot", "Binance Convert", null, "BTC", "0.00186818", null, ""],
  [null, null, "1", "2025-10-13 08:43:58", null, "Funding", "Binance Convert", null, "USDT", "-202.8", null, ""],
  [null, null, "1", "2025-10-13 08:43:58", null, "Spot", "Binance Convert", null, "USDT", "202.8", null, ""],
  [null, null, "1", "2025-10-13 08:43:58", null, "Spot", "Binance Convert", null, "USDT", "-214.69", null, ""],
];

describe("historial de Binance en castellano", () => {
  const d = readBinanceLedger([{ name: "Sheet0", rows: ES }], "Binance-Historial.xlsx")!;
  const t = d.data.transactions;

  it("encuentra el encabezado aunque haya datos arriba y columnas vacías", () => {
    expect(d).toMatchObject({ method: "tabular", data: { platform: "Binance" } });
    expect(d.warnings).toEqual([]);
  });

  it("une las dos puntas de un Convert aunque Binance las anote con un segundo de diferencia", () => {
    expect(t.filter((x) => x.type === "sell").map((x) => [x.symbol, x.amount])).toEqual([["BIO", 0.28], ["VANA", 0.4]]);
    const buy = t.find((x) => x.type === "buy")!;
    expect(buy).toMatchObject({ symbol: "BTC", quantity: 0.00186818, amount: -214.69 });
    expect(t.find((x) => x.type === "deposit")).toMatchObject({ amount: 202.8, currency: "USD" });
  });

  it("los rendimientos diarios se suman en uno por mes", () => {
    const bnb = t.filter((x) => x.symbol === "BNB");
    expect(bnb).toHaveLength(1);
    expect(bnb[0].quantity).toBeCloseTo(0.00000422, 10);
    expect(bnb[0]).toMatchObject({ date: "2025-01-02", description: "Rendimiento en BNB (Binance) · 2 pagos del mes" });
  });
});

const STATEMENT = `ACCOUNT STATEMENT
Report Period
June 04, 2026 - December 02, 2026 Summary for your account in this period
Total Account Value (Net of Debt): 277.95 USD
Binance Services Latinoamérica
Asset Allocation Your Consolidated Top 10 Assets
BTC
Bitcoin 0.004695 0.004695 / 0.000000 $58,935.240000 $63,886.000000 / $-4,950.760000 $276.72 $299.97 / $-23.25
Crypto Holdings (As of December 02, 2026)
Symbol Price Quantity Value (USD)
BTC
Bitcoin $58,935.240000 $-4,950.760000 0.004695 0.000000 $276.72 $-23.25
ID / Email Quantity Value (USD)
321706158 / x@gmail.com 0.004695 0.000000 $276.72 $-23.25
USDT
TetherUS $1.000000 $0.000000 1.199201 0.000000 $1.20 $0.00
ID / Email Quantity Value (USD)
321706158 / x@gmail.com 1.199201 0.000000 $1.20 $0.00
0G
0G $0.100600 $-0.243400 0.033160 0.000000 $0.00 $-0.01
Stock Holdings (As of December 02, 2026)
Symbol Qty Market Price (USD) Market Value (USD)`;

describe("estado de cuenta de Binance (PDF)", () => {
  it("toma todos los activos y la fecha de cierre del período", () => {
    const d = readBinanceStatement(STATEMENT, "AccountStatementPeriod.pdf")!;
    expect(d).toMatchObject({ kind: "holdings", method: "tabular", data: { platform: "Binance", asOf: "2026-12-02", currency: "USD" } });
    expect(d.data.holdings.map((h) => h.symbol)).toEqual(["BTC", "USDT", "0G"]);
    expect(d.data.holdings[0]).toMatchObject({ assetType: "crypto", quantity: 0.004695, price: 58935.24 });
    expect(d.data.holdings[1]).toMatchObject({ assetType: "cash", price: 1 });
    expect(d.warnings).toEqual([]);
  });

  it("no toma otros PDF", () => {
    expect(readBinanceStatement("Resumen de cuenta Banco", "x.pdf")).toBeNull();
  });
});

const DIR = "tests/fixtures/private/binance";
const real = existsSync(`${DIR}/historial.xlsx`) && existsSync(`${DIR}/statement.pdf`);
const file = (p: string, name: string) => { const b = readFileSync(p); return { name, buffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }; };

describe.skipIf(!real)("archivos reales de Binance", () => {
  it("el historial se lee sin IA y el estado de cuenta trae los 28 activos al 02/12", async () => {
    const h = await parseDocument(file(`${DIR}/historial.xlsx`, "Binance-Historial-de-transacciones.xlsx"));
    const s = await parseDocument(file(`${DIR}/statement.pdf`, "AccountStatementPeriod.pdf"));
    expect(h).toMatchObject({ method: "tabular", kind: "transactions" });
    expect(h.data.transactions.length).toBeLessThan(200); // 891 filas, con los rendimientos agrupados por mes
    expect(h.warnings).toEqual([]);
    expect(s).toMatchObject({ method: "tabular", data: { asOf: "2026-12-02" } });
    expect(s.data.holdings).toHaveLength(28);
    const value = s.data.holdings.reduce((a, x) => a + (x.marketValue ?? 0), 0);
    expect(value).toBeCloseTo(384.39, 0);
    // Juntos, lo que ya había antes de 2025 entra como saldo inicial: no hay ganancias inventadas.
    const batch = mergeDocuments([h, s]);
    const { rec, notes } = settle({ batch, wallet: null, prev: null, keys: new Set(), stored: [], history: [], platform: "Binance" });
    expect(rec.issues).toEqual([]);
    expect(notes.join(" ")).toMatch(/saldo inicial/);
  });
});
