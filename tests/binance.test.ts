/** Historial de transacciones de Binance: lector propio. */
import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { readBinanceLedger } from "../src/lib/import/binance";
import { parseDocument } from "../src/lib/import/pipeline";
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
