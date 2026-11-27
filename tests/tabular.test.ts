import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { readCsv, readXlsx } from "../src/lib/import/readers";
import { parseSheets, guessPlatform, inferTxType, inferAssetType } from "../src/lib/import/tabular";
import { parseNumber, parseDate } from "../src/lib/import/normalize";

describe("números y fechas", () => {
  it("formatos de número", () => {
    expect(parseNumber("1.234,56")).toBe(1234.56);
    expect(parseNumber("1,234.56")).toBe(1234.56);
    expect(parseNumber("-$50,256.29")).toBe(-50256.29);
    expect(parseNumber("(1.500,00)")).toBe(-1500);
    expect(parseNumber("12,5%")).toBeCloseTo(0.125);
    expect(parseNumber("1.234", ",")).toBe(1234);
    expect(parseNumber("1,234", ".")).toBe(1234);
    expect(parseNumber("N/A")).toBeNull();
  });
  it("formatos de fecha", () => {
    expect(parseDate("03/11/2026", "dmy")).toBe("2026-11-03");
    expect(parseDate("11/03/2026", "mdy")).toBe("2026-11-03");
    expect(parseDate("25/11/2026", "mdy")).toBe("2026-11-25");
    expect(parseDate(46329)).toBe("2026-11-03");
    expect(parseDate("3 nov 2026")).toBe("2026-11-03");
  });
  it("tipos", () => {
    expect(inferTxType("Cash", "Non-resident Alien Tax")).toBe("tax");
    expect(inferTxType("Cash Dividend Received")).toBe("dividend");
    expect(inferTxType("Buy 176.00000 Share(s) Of Googl")).toBe("buy");
    expect(inferTxType("Venta de títulos")).toBe("sell");
    expect(inferAssetType("Money Market Funds")).toBe("cash");
    expect(inferAssetType("Exchange-Traded Funds", "ISHARES BITCOIN TR ETF")).toBe("crypto");
    expect(inferAssetType("CEDEAR")).toBe("stock");
    expect(inferAssetType(null, "NVIDIA CORP COM", "NVDA")).toBe("stock");
    expect(inferAssetType(null, "ALPHABET INC CL A")).toBe("stock");
    expect(inferAssetType(null, "IREN LTD REGISTERED SHS ISIN#AU0000185993")).toBe("stock");
    expect(inferAssetType(null, "FORS FUND", "MMFFORS")).toBe("cash");
    expect(inferTxType("Cash", "Return Of Principal Received")).toBe("capital_return");
  });
});

describe("CSV genérico en español", () => {
  it("lee tenencias de un broker argentino", () => {
    const sheets = readCsv([
      "Tenencia al 25/11/2026",
      "Especie;Descripción;Cantidad;Precio;Valuación",
      "GGAL;Grupo Financiero Galicia;1.500;6.250,50;9.375.750,00",
      "AL30;Bono Rep. Argentina 2030;10.000;850,25;8.502.500,00",
      "Total;;;;17.878.250,00",
    ].join("\n"));
    const r = parseSheets(sheets, "tenencia.csv")!;
    expect(r.kind).toBe("holdings");
    expect(r.data.asOf).toBe("2026-11-25");
    expect(r.data.holdings).toHaveLength(2);
    expect(r.data.holdings[0]).toMatchObject({ symbol: "GGAL", quantity: 1500, price: 6250.5, marketValue: 9375750 });
    expect(r.data.holdings[1].assetType).toBe("bond");
  });
});

const dir = "tests/fixtures/private";
const has = existsSync(`${dir}/pershing-holdings.xlsx`);

describe.runIf(has)("exports reales (privados)", () => {
  it("Holdings", async () => {
    const sheets = await readXlsx((await readFile(`${dir}/pershing-holdings.xlsx`)).buffer as ArrayBuffer);
    const r = parseSheets(sheets, "Copia de Holdings.xlsx")!;
    expect(guessPlatform(sheets)).toBe("Pershing");
    expect(r.kind).toBe("holdings");
    expect(r.data.asOf).toBe("2026-11-03");
    const total = r.data.holdings.reduce((s, h) => s + (h.marketValue ?? 0), 0);
    expect(total).toBeCloseTo(918452.89, 1);
    expect(r.data.cash).toBeCloseTo(188681.48, 2);
    const ibit = r.data.holdings.find((h) => h.symbol === "IBIT")!;
    expect(ibit.quantity).toBe(2533);
    expect(ibit.assetType).toBe("crypto");
    expect(r.data.holdings.find((h) => h.symbol === "STRC")!.assetType).toBe("preferred");
  });
  it("UnrealizedGainLoss (lotes)", async () => {
    const sheets = await readXlsx((await readFile(`${dir}/pershing-ugl.xlsx`)).buffer as ArrayBuffer);
    const r = parseSheets(sheets, "UnrealizedGainLoss_11_03_2026.xlsx")!;
    expect(r.kind).toBe("gains");
    expect(r.data.asOf).toBe("2026-11-03");
    const bySym = Object.fromEntries(r.data.holdings.map((h) => [h.symbol, h]));
    expect(bySym.IBIT.quantity).toBe(2533);
    expect(bySym.IBIT.costBasis).toBeCloseTo(90202.87, 2);
    expect(bySym.GOOGL.quantity).toBe(176);
    expect(bySym.MU.costBasis).toBeCloseTo(148617, 2);
    expect(bySym.MMFFORS.assetType).toBe("cash");
  });
  it("History", async () => {
    const sheets = await readXlsx((await readFile(`${dir}/pershing-history.xlsx`)).buffer as ArrayBuffer);
    const r = parseSheets(sheets, "Copia de History.xlsx")!;
    expect(r.kind).toBe("transactions");
    const tx = r.data.transactions;
    expect(tx).toHaveLength(12);
    const buy = tx.find((t) => t.symbol === "GOOGL")!;
    expect(buy).toMatchObject({ type: "buy", quantity: 176, amount: -50012.74, date: "2026-10-29" });
    expect(tx.filter((t) => t.type === "tax")).toHaveLength(4);
    expect(tx.filter((t) => t.type === "dividend").reduce((s, t) => s + (t.amount ?? 0), 0)).toBeCloseTo(807.55, 2);
  });
});
