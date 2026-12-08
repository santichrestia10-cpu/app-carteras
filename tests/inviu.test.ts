import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readInviuHoldings, readInviuMovements } from "../src/lib/import/inviu";
import { parseDocument } from "../src/lib/import/pipeline";

const PDF = `ALyC Integral, N° 205, ACyD de FCI, Nº 17 y ACyDI Nº 121 de la CNV
Tte. Gral. Juan D. Perón 430 Piso 22 C1038AAF Buenos Aires
Tel. 0800-888-6848
Información de Movimientos: desde 27/01/2024 hasta 27/11/2026
Operación Concertación Liquidación Descripción Monto
REVERSE_REPURCHASE_AGREEMENT_EXPIRATION 26/11/2026 27/11/2026 Boleto / 4410381 / APCOLFUT / 1 / $ ARS
2.316.198,27
Colocación 26/11/2026 26/11/2026 Caución colocadora del 26/11 ARS
-2.315.129,00
Colocación 27/11/2026 27/11/2026 Caución colocadora del 27/11 ARS
-2.316.198,00
Venta 12/11/2026 13/11/2026 Boleto / 4238906 / VENTA / 1 / WMT / $ ARS
1.064.667,17
Renta 02/11/2026 02/11/2026 Interest payment (INTR) - DISN / BPOB8 USD 25,68
Renta 02/11/2026 02/11/2026 Interest payment (INTR) - DISN / BPOB8 ARS -140,92
Ingreso dividendo 02/10/2026 02/10/2026 Dividendo en efectivo / NVDA USD 0,60
Suscripción 04/09/2026 04/09/2026 Liquidación de Suscripción / 323164 /
AXIS E.DOLAR A USD -400,00
Depósito 04/09/2026 04/09/2026 Recibo de Cobro / 327171 USD 401,92
Compra 23/07/2026 24/07/2026 Boleto / 2718754 / CPRA / 1 / WMT / U$S USD -579,75
Retención 17/04/2026 17/04/2026 Amortización / S17A6 ARS
3.719.111,76
Devolución 16/03/2026 16/03/2026 Movimiento Manual / TRASPASO SALDO DE CUENTA USD 1.000,00
Retiro 12/09/2025 12/09/2025 Comprobante de Pago / 314359 ARS -8.117,62
Compra 13/08/2025 18/08/2025 Boleto / 1661615 / LIPCOMPRA / 2 / S16E6
/ $
ARS
-3.015.000,00
LIQUID_BALANCE_PERFORMANCE 18/08/2025 18/08/2025 Movimiento Manual / Rendimiento diario /
$15.300,50
ARS 73,64
Depósito 07/08/2025 07/08/2025 Recibo de Cobro / 281397 USD 9.520,00`;

describe("comprobante de movimientos de Inviu (PDF)", () => {
  const d = readInviuMovements(PDF, "inviu-comprobante-movimientos.pdf")!;
  const t = d.data.transactions;
  const by = (type: string, symbol?: string) => t.filter((x) => x.type === type && (symbol === undefined || x.symbol === symbol));

  it("se reconoce y trae la fecha del período", () => {
    expect(d).toMatchObject({ method: "tabular", kind: "transactions", data: { platform: "Inviu", asOf: "2026-11-27" } });
    expect(d.warnings).toEqual([]);
  });

  it("compras y ventas con el símbolo del boleto y la moneda, aunque el monto esté en otra línea", () => {
    expect(by("sell", "WMT")[0]).toMatchObject({ date: "2026-11-12", amount: 1064667.17, currency: "ARS" });
    expect(by("buy", "WMT")[0]).toMatchObject({ date: "2026-07-23", amount: -579.75, currency: "USD" });
    expect(by("buy", "S16E6")[0]).toMatchObject({ amount: -3015000, currency: "ARS" });
    expect(by("buy", "AXIS E.DOLAR A")[0]).toMatchObject({ amount: -400, currency: "USD" });
  });

  it("cauciones: solo el interés, y la colocación sin vencimiento no cuenta", () => {
    const repos = t.filter((x) => /cauci/i.test(x.description ?? ""));
    expect(repos).toHaveLength(1);
    expect(repos[0]).toMatchObject({ type: "interest", date: "2026-11-27", currency: "ARS" });
    expect(repos[0].amount).toBeCloseTo(1069.27, 2);
  });

  it("rentas, dividendos, gastos, amortizaciones, depósitos y retiros", () => {
    expect(by("interest", "BPOB8")[0]).toMatchObject({ amount: 25.68, currency: "USD" });
    expect(by("fee", "BPOB8")[0]).toMatchObject({ amount: -140.92, currency: "ARS" });
    expect(by("dividend", "NVDA")[0]).toMatchObject({ amount: 0.6, currency: "USD" });
    expect(by("capital_return", "S17A6")[0]).toMatchObject({ amount: 3719111.76 });
    expect(by("deposit").map((x) => x.amount)).toEqual([401.92, 1000, 9520]);
    expect(by("withdrawal")[0]).toMatchObject({ amount: -8117.62, currency: "ARS" });
    expect(t.find((x) => x.description === "Rendimiento diario del saldo")).toMatchObject({ type: "interest", amount: 73.64, currency: "ARS" });
  });

  it("no toma otros PDF", () => {
    expect(readInviuMovements("Resumen de cuenta de otro broker", "x.pdf")).toBeNull();
  });
});

describe("tenencias de Inviu (Excel)", () => {
  const H = ["Ticker", "Nombre", "Cantidad", "Garantía", "Disponibles", "Moneda", "Precio actual", "Monto $", "Equivalente U$S", "Costo (PPC)", "Monto invertido", "Resultado", "Var %", "MTM Acumulado"];
  const rows = [
    [], ["Fecha de solicitud:", "27/11/2026 16:29:40", null, null, "Comitente:", "244568"], ["Fecha de valuación:", "30/11/2026"], ["TC USD MEP:", 1657.826], ["TC USD CCL:", 1753.741], [],
    ["Tenencias en Portfolio"], [], ["Tipo de Activo: Moneda"], H,
    ["ARS", "Pesos", null, 0, 2319464.72, "ARS", 1, null, null, 0, null, null, 0], ["USD", "Dólar", null, 0, 37.27, "ARS", 1657.826, null, null, 0], [], [null, "Subtotal Disponibilidades"], [],
    ["Tipo de Activo: Cedear"], H, ["NVDA", "CEDEAR NVIDIA CORPORATION", null, 0, 89, "ARS", 10990, null, null, 13360.68124, null, null, -17.74], [], [null, "Subtotal Cedears"], [],
    ["Tipo de Activo: Fondos"], H, ["AXIS E.DOLAR A", "AXIS AXIS E.DOLAR A", null, 0, 1168.0594, "USD", 1.0438, null, null, 1.047, null, null, -0.31], [], [null, "Subtotal Fondos"], [], ["Total"],
  ];
  const d = readInviuHoldings([{ name: "Sheet1", rows }], "Tenencias-244568.xlsx")!;

  it("fecha, cuenta, MEP y tenencias por tipo", () => {
    expect(d).toMatchObject({ method: "tabular", kind: "holdings", data: { platform: "Inviu", asOf: "2026-11-27", accountName: "244568", fx: { ARS: 1657.826 } } });
    expect(d.data.holdings.map((h) => [h.symbol, h.assetType, h.currency])).toEqual([["ARS", "cash", "ARS"], ["USD", "cash", "USD"], ["NVDA", "stock", "ARS"], ["AXIS E.DOLAR A", "fund", "USD"]]);
    const nvda = d.data.holdings[2];
    expect(nvda).toMatchObject({ quantity: 89, price: 10990, marketValue: 978110 });
    expect(nvda.costBasis).toBeCloseTo(1189100.63, 1);
    expect(d.data.holdings[1]).toMatchObject({ quantity: 37.27, price: 1, marketValue: 37.27 });
  });
});

const DIR = "tests/fixtures/private/inviu";
const real = existsSync(`${DIR}/comprobante.pdf`) && existsSync(`${DIR}/tenencias.xlsx`);
const file = (p: string, name: string) => { const b = readFileSync(p); return { name, buffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }; };

describe.skipIf(!real)("archivos reales de Inviu", () => {
  it("los dos se leen sin IA", async () => {
    const m = await parseDocument(file(`${DIR}/comprobante.pdf`, "inviu-comprobante-movimientos.pdf"));
    const h = await parseDocument(file(`${DIR}/tenencias.xlsx`, "Tenencias-244568.xlsx"));
    expect(m).toMatchObject({ method: "tabular", kind: "transactions", warnings: [] });
    expect(m.data.transactions.length).toBeGreaterThan(100);
    expect(m.data.transactions.filter((t) => t.type === "other")).toEqual([]);
    expect(h).toMatchObject({ method: "tabular", kind: "holdings", data: { asOf: "2026-11-27" } });
    expect(h.data.holdings).toHaveLength(15);
  });
});
