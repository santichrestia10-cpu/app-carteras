import { describe, expect, it } from "vitest";
import { matchesPortfolio, splitByAccount } from "../src/lib/import/accounts";
import type { Holding, ParsedDocument, Transaction } from "../src/lib/model";

const h = (symbol: string, quantity = 10, marketValue = 1000, assetType: Holding["assetType"] = "stock"): Holding => ({ symbol, assetType, quantity, marketValue });
const buy = (date: string, symbol: string): Transaction => ({ date, type: "buy", symbol, quantity: 1, amount: -100 });
const doc = (fileName: string, kind: ParsedDocument["kind"], holdings: Holding[], transactions: Transaction[] = [], asOf: string | null = null, platform: string | null = null): ParsedDocument =>
  ({ fileName, kind, method: "tabular", warnings: [], data: { platform, currency: "USD", asOf, holdings, transactions, cash: null } });

const ibkr = () => doc("U17562773.pdf", "holdings", [h("NU"), h("MSFT"), h("MELI"), h("BTC", 0.08, 5000, "crypto"), h("USD", 1136, 1136, "cash")],
  [buy("2026-03-30", "MELI"), buy("2026-03-30", "MSFT"), buy("2026-03-30", "NU"), buy("2026-04-01", "BTC.USD-PAXOS")], "2026-11-26", "Interactive Brokers");
const pershingCosts = () => doc("UnrealizedGainLoss_11_27_2026.xlsx", "gains",
  ["NVDA", "MU", "STRC", "IBIT", "GOOGL", "VST", "LLY", "SNDK", "IREN"].map((s) => h(s)), [], "2026-11-27");

describe("archivos de cuentas distintas en la misma carga", () => {
  it("caso real: extracto de un broker + costos de otra cuenta", () => {
    const groups = splitByAccount([ibkr(), pershingCosts()]);
    expect(groups).toHaveLength(2);
    expect(groups[0].files).toEqual(["U17562773.pdf"]);
    expect(groups[0].platform).toBe("Interactive Brokers");
    expect(groups[1].files).toEqual(["UnrealizedGainLoss_11_27_2026.xlsx"]);
    expect(groups[1].symbols).toContain("NVDA");
  });

  it("el historial de movimientos de la misma cuenta va con su extracto", () => {
    const history = doc("historial.pdf", "transactions", [], [buy("2026-03-30", "MELI"), buy("2026-04-01", "BTC")]);
    expect(splitByAccount([ibkr(), history])).toEqual([]);
    const groups = splitByAccount([ibkr(), history, pershingCosts()]);
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.files.includes("historial.pdf"))?.files).toContain("U17562773.pdf");
  });

  it("movimientos de otra cuenta se separan", () => {
    const other = doc("activity.xlsx", "transactions", [], [buy("2026-05-02", "NVDA"), buy("2026-06-02", "MU")]);
    expect(splitByAccount([ibkr(), other])).toHaveLength(2);
  });

  it("tenencias y costos de la misma cuenta no se separan", () => {
    const holdings = doc("tenencias.xlsx", "holdings", ["NVDA", "MU", "STRC", "IBIT"].map((s) => h(s)), [], "2026-11-27");
    expect(splitByAccount([holdings, pershingCosts()])).toEqual([]);
  });

  it("varias capturas del mismo día de una lista larga no se separan", () => {
    const a = doc("captura1.png", "holdings", [h("AAPL"), h("KO"), h("PEP")], [], "2026-11-27");
    const b = doc("captura2.png", "holdings", [h("GGAL"), h("YPF"), h("PAMP")], [], "2026-11-27");
    expect(splitByAccount([a, b])).toEqual([]);
  });

  it("un archivo solo con aportes o efectivo no genera aviso", () => {
    const deposits = doc("aportes.csv", "transactions", [], [{ date: "2026-02-03", type: "deposit", amount: 30009 }]);
    const cash = doc("saldo.pdf", "statement", [h("USD", 500, 500, "cash")], [], "2026-11-27");
    expect(splitByAccount([ibkr(), deposits, cash])).toEqual([]);
  });

  it("cortes lejanos de la misma cuenta con rotación parcial no se separan", () => {
    const old = doc("enero.xlsx", "holdings", [h("NU"), h("AAPL"), h("KO"), h("PEP"), h("T")], [], "2026-01-31");
    expect(splitByAccount([ibkr(), old])).toEqual([]);
  });
});

describe("¿la carga es de esta cartera?", () => {
  it("ningún activo en común: es de otra cartera", () => {
    expect(matchesPortfolio(["NVDA", "MU", "LLY"], ["NU", "MSFT", "MELI", "BTC"])).toBe(false);
  });
  it("coincide alguno, o no hay con qué comparar: sigue", () => {
    expect(matchesPortfolio(["NU", "AAPL"], ["NU", "MSFT"])).toBe(true);
    expect(matchesPortfolio(["BTC.USD-PAXOS", "ETH"], ["BTC", "MSFT"])).toBe(true);
    expect(matchesPortfolio(["NVDA", "MU"], [])).toBe(true);
    expect(matchesPortfolio(["NVDA"], ["NU", "MSFT"])).toBe(true);
  });
});
