import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readInviuMovements, readInviuStatement, readInviuStatementSheets } from "../src/lib/import/inviu";
import { parseDocument } from "../src/lib/import/pipeline";
import { alreadyStored } from "../src/lib/import/dedupe";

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
Rescate 23/07/2026 24/07/2026 Liquidación de Rescate / 263648 / AXIS E. DOLAR A USD 511,63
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
    expect(by("sell", "AXIS E.DOLAR A")[0]).toMatchObject({ amount: 511.63, currency: "USD" }); // "E. DOLAR" unificado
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

const DIR = "tests/fixtures/private/inviu";
const real = existsSync(`${DIR}/comprobante.pdf`);
const file = (p: string, name: string) => { const b = readFileSync(p); return { name, buffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }; };

describe.skipIf(!real)("archivos reales de Inviu", () => {
  it("el comprobante se lee sin IA", async () => {
    const m = await parseDocument(file(`${DIR}/comprobante.pdf`, "inviu-comprobante-movimientos.pdf"));
    expect(m).toMatchObject({ method: "tabular", kind: "transactions", warnings: [] });
    expect(m.data.transactions.length).toBeGreaterThan(100);
    expect(m.data.transactions.filter((t) => t.type === "other")).toEqual([]);
  });
});

const STATEMENT = `ALyC Integral, N° 205, ACyD de FCI, Nº 17 y ACyDI Nº 121 de la CNV
Búsqueda por:
Fecha de liquidación
Rango de Fechas
1/1/2023 a 7/1/2027
Cuenta comitente:
163295
Cliente
Nombre Apellido 20123456789
Disponible - Cartera monetaria
PESOS - $
Fecha de
Concertación
Fecha de
Liquidación
Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
31/3/2023 31/3/2023 Recibo de Cobro / 55562 Recibo de Cobro - - 0,00 2.000,00 2.000,00 2.000,00
3/4/2023 3/4/2023 Bloqueo Monetario por Suscripción de FCI Premium / Pendiente de Liquidación - - - 0,00 -2.000,00 -2.000,00 0,00
3/4/2023 3/4/2023 Liquidación de Suscripción / 41367 / Premium Liquidación de
Suscripción
Premium - 0,00 -2.000,00 -2.000,00 -2.000,00
3/4/2023 3/4/2023 Desbloqueo Monetario por Liquidación de Suscripción / 41367 / Premium - - - 0,00 2.000,00 2.000,00 0,00
5/6/2023 5/6/2023 Acreditación de Cheque #4226 / BANCO DE GALICIA / Recibo de Cobro /
118931
- - - 0,00 370.794,80 370.794,80 370.794,80
=====2
19/5/2023 19/5/2023 Comprobante de Pago / 72264 Comprobante de Pago - - 0,00 -50,00 -50,00 370.744,80
7/8/2023 7/8/2023 Liquidación de Rescate / 146393 / Premium Liquidación de Rescate Premium - 0,00 2.100,00 2.100,00 372.844,80
7/8/2023 7/8/2023 Boleto / 511046 / CPRA / 0 / AL30 / $ CPRA AL30 2.513,00 169,12 -425.011,13 -426.328,66 -53.483,86
25/8/2023 25/8/2023 Movimiento Manual / Rendimiento diario / $2.580,41 - - - 0,00 6,67 6,67 -53.477,19
17/4/2024 17/4/2024 Dividendo en efectivo / BYMA Dividendo en efectivo BYMA - 0,00 232,23 232,23 -53.244,96
17/4/2024 17/4/2024 Movimientos Manuales Genéricos - Retención Impositiva BYMA - - - 0,00 0,00 -52,03 -53.296,99
26/1/2024 26/1/2024 Renta / T2X4 Renta T2X4 - 0,00 19,87 19,87 -53.277,12
10/1/2024 10/1/2024 Boleto / 1100001 / CPRA / 0 / T2X4 / $ CPRA T2X4 354,00 12,00 -4.248,00 -4.260,00 -57.537,12
26/7/2024 26/7/2024 Amortización / T2X4 Amortización T2X4 - 0,00 5.569,94 5.569,94 -47.707,18
29/8/2025 29/8/2025 Boleto / 1819870 / APCOLCON / 0 / $ APCOLCON $ - 0,00 -1.001.820,66 -1.001.820,66 -1.049.527,84
29/8/2025 1/9/2025 Boleto / 1819871 / APCOLFUT / 3 / $ APCOLFUT $ - 0,00 1.004.710,84 1.004.572,70 -44.955,14
26/6/2026 30/6/2026 Boleto / 2414658 / LIPCOMPRA / 2 / TXO7 / $ LIPCOMPRA TXO7 3.050.000,00 0,92 -2.806.000,00 -2.813.015,00 -2.857.970,14
30/10/2025 30/10/2025 Boleto / 2535418 / VENTA / 0 / PAMP / $ VENTA PAMP -162,00 4.780,00 774.360,00 771.080,58 -2.086.889,56
2/1/2025 3/1/2025 Boleto / 2000001 / CPRA / 0 / PAMP / $ CPRA PAMP 162,00 3.000,00 -486.000,00 -487.500,00 -2.574.389,56
30/11/2026 30/11/2026 Interest payment (INTR) - DISN / AO27 - - - 0,00 0,00 -4,06 -2.578.653,62
- - Saldo al 07/01/2027 - - - - - - -2.578.653,62
Dólar MEP - U$S
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
8/8/2023 10/8/2023 Boleto / 522066 / VENTA / 2 / AL30 / U$S VENTA AL30 -2.513,00 0,33 821,00 818,46 818,46
30/11/2026 30/11/2026 Interest payment (INTR) - DISN / AO27 - - - 0,00 5,00 4,97 823,43
- - Saldo al 07/01/2027 - - - - - - 823,43
Disponible - Instrumentos
BONO REP. ARGENTINA USD STEP UP 2030 - AL30 /5921
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
7/8/2023 7/8/2023 Boleto / 511046 / CPRA / 0 / AL30 / $ CPRA AL30 2.513,00 169,12 425.011,13 -426.328,66 2.513,00
8/8/2023 10/8/2023 Boleto / 522066 / VENTA / 2 / AL30 / U$S VENTA AL30 -2.513,00 0,33 821,00 818,46 0,00
- - Saldo al 07/01/2027 - - - - - - 0,00
BONO TESORO NACIONAL CERO CUPON AJUSTABLE CER 29/10/27 $ - TZXO7 /9418
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
26/6/2026 30/6/2026 Boleto / 2414658 / LIPCOMPRA / 2 / TXO7 / $ LIPCOMPRA TXO7 3.050.000,00 0,92 2.806.000,00 -2.813.015,00 3.050.000,00
- - Saldo al 07/01/2027 - - - - - - 3.050.000,00
BONOS REP ARG AJ CER VT.26/07/24 $ C.G - T2X4 /5405
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
10/1/2024 10/1/2024 Boleto / 1100001 / CPRA / 0 / T2X4 / $ CPRA T2X4 354,00 12,00 4.248,00 -4.260,00 354,00
26/7/2024 26/7/2024 Amortización / T2X4 Amortización T2X4 -354,00 15,70 - - 0,00
- - Saldo al 07/01/2027 - - - - - - 0,00
ECOGAS INV. CL.D 1 V. ESCRIT - ECOG /30069
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
1/10/2025 1/10/2025 Movimiento Manual / Dividendo en acciones CEPU - - 5,00 1.600,00 - - 5,00
- - Saldo al 07/01/2027 - - - - - - 5,00
FIMA PREMIUM - CLASE A - Premium
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
3/4/2023 3/4/2023 Liquidación de Suscripción / 41367 / Premium Liquidación de Suscripción Premium 108,45 18,44 - - 108,45
7/8/2023 7/8/2023 Liquidación de Rescate / 146393 / Premium Liquidación de Rescate Premium -108,45 19,36 - - 0,00
- - Saldo al 07/01/2027 - - - - - - 0,00
PAMPA ENERGIA S,A, ESCRIT, 1 - PAMP /457
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
2/1/2025 3/1/2025 Boleto / 2000001 / CPRA / 0 / PAMP / $ CPRA PAMP 162,00 3.000,00 486.000,00 -487.500,00 162,00
30/10/2025 30/10/2025 Boleto / 2535418 / VENTA / 0 / PAMP / $ VENTA PAMP -162,00 4.780,00 774.360,00 771.080,58 0,00
- - Saldo al 07/01/2027 - - - - - - 0,00
YPF S.A. ESCRIT. "D" 1 VOTO - YPFD /710
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
2/5/2025 2/5/2025 Dividendo en acciones / YPFD Dividendo en acciones YPFD 513,00 7.840,00 - - 513,00
- - Saldo al 07/01/2027 - - - - - - 513,00
No disponible - Cartera monetaria
PESOS - $
Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo
3/4/2023 3/4/2023 Bloqueo Monetario por Suscripción de FCI Premium / Pendiente de Liquidación - - - 0,00 2.000,00 2.000,00 2.000,00
5/6/2023 5/6/2023 Recibo de Cobro / 118931 Recibo de Cobro - - 0,00 370.794,80 370.794,80 370.794,80
- - Saldo al 07/01/2027 - - - - - - 0,00`;

describe("estado de cuenta de Inviu (PDF, 'voucher')", () => {
  const d = readInviuStatement(STATEMENT, "inviu-voucher.pdf")!;
  const t = d.data.transactions;
  const by = (type: string, symbol?: string) => t.filter((x) => x.type === type && (symbol === undefined || x.symbol === symbol));

  it("se reconoce, y los saldos del propio reporte cierran con lo leído", () => {
    expect(d).toMatchObject({ method: "tabular", kind: "transactions", data: { platform: "Inviu", accountName: "Comitente 163295", asOf: "2026-11-30" } });
    expect(d.warnings).toEqual([]);
    expect(readInviuMovements(STATEMENT, "x.pdf")).toBeNull();
  });

  it("boletos con cantidad, precio y comisión; el ticker se corrige con el libro del instrumento", () => {
    expect(by("buy", "AL30")[0]).toMatchObject({ date: "2023-08-07", quantity: 2513, price: 169.12, amount: -426328.66, currency: "ARS" });
    expect(by("buy", "AL30")[0].fees).toBeCloseTo(1317.53, 2);
    expect(by("sell", "AL30")[0]).toMatchObject({ date: "2023-08-08", quantity: 2513, price: 0.33, amount: 818.46, currency: "USD" });
    expect(by("sell", "PAMP")[0]).toMatchObject({ quantity: 162, price: 4780, amount: 771080.58 });
    expect(by("buy", "TZXO7")[0]).toMatchObject({ quantity: 3050000, price: 0.92, amount: -2813015 }); // licitación primaria (LIPCOMPRA), ticker TXO7 en la caja
    expect(by("buy", "TXO7")).toEqual([]);
    // El mismo boleto está en la caja y en el libro del instrumento: una sola vez.
    expect(by("buy").length + by("sell").length).toBe(9);
  });

  it("fondos: el importe de la caja con las cuotapartes del libro del fondo", () => {
    expect(by("buy", "Premium")[0]).toMatchObject({ date: "2023-04-03", quantity: 108.45, price: 18.44, amount: -2000 });
    expect(by("sell", "Premium")[0]).toMatchObject({ quantity: 108.45, price: 19.36, amount: 2100 });
  });

  it("aportes, retiros, rendimientos, dividendos, rentas, retenciones y cauciones (solo el interés)", () => {
    expect(by("deposit").map((x) => x.amount)).toEqual([2000, 370794.8]);
    expect(by("withdrawal")[0]).toMatchObject({ amount: -50 });
    expect(t.find((x) => x.description === "Rendimiento diario del saldo")).toMatchObject({ type: "interest", amount: 6.67 });
    expect(by("dividend", "BYMA")[0]).toMatchObject({ amount: 232.23 });
    expect(by("tax", "BYMA")[0]).toMatchObject({ amount: -52.03 });
    expect(by("interest", "T2X4")[0]).toMatchObject({ amount: 19.87 });
    expect(by("interest", "AO27")[0]).toMatchObject({ amount: 4.97, currency: "USD" });
    expect(by("fee", "AO27")[0]).toMatchObject({ amount: -4.06, currency: "ARS" });
    const repo = t.filter((x) => /cauci/i.test(x.description ?? ""));
    expect(repo).toHaveLength(1);
    expect(repo[0]).toMatchObject({ type: "interest", date: "2025-09-01", currency: "ARS" });
    expect(repo[0].amount).toBeCloseTo(2752.04, 2);
    expect(t.filter((x) => /APCOL|Bloqueo|Desbloqueo/.test(x.description ?? ""))).toEqual([]);
  });

  it("en especie: amortización total como venta, dividendos en acciones, acciones recibidas de otra empresa", () => {
    expect(by("sell", "T2X4")[0]).toMatchObject({ date: "2024-07-26", quantity: 354, amount: 5569.94 });
    expect(by("sell", "T2X4")[0].price).toBeCloseTo(15.73, 2);
    expect(by("split", "YPFD")[0]).toMatchObject({ quantity: 513, amount: 0 });
    expect(by("transfer_in", "ECOG")[0]).toMatchObject({ quantity: 5, price: null });
    expect(by("other")).toEqual([]);
  });

  it("avisa si lo leído no cierra con los saldos del reporte", () => {
    const broken = STATEMENT.replace("VENTA PAMP -162,00 4.780,00 774.360,00 771.080,58 -2.086.889,56", "VENTA PAMP -162,00 4.780,00 774.360,00 771.080,58 -2.086.889,56".replace("-162,00", "-100,00"));
    const w = readInviuStatement(broken, "x.pdf")!.warnings.join(" ");
    expect(w).toMatch(/PAMP/);
  });
});

describe.skipIf(!existsSync(`${DIR}/voucher.pdf`))("estado de cuenta real de Inviu", () => {
  it("se lee sin IA, sin avisos y cierra con los saldos del reporte", async () => {
    const m = await parseDocument(file(`${DIR}/voucher.pdf`, "inviu-voucher.pdf"));
    expect(m).toMatchObject({ method: "tabular", kind: "transactions", warnings: [] });
    expect(m.data.transactions.length).toBeGreaterThan(500);
    expect(m.data.transactions.filter((t) => t.type === "other")).toEqual([]);
    expect(m.data.transactions.filter((t) => (t.type === "buy" || t.type === "sell") && !t.quantity)).toEqual([]);
  });
});

describe("estado de cuenta sobre una cartera cargada con el comprobante de movimientos", () => {
  it("no duplica lo que el comprobante escribió con otro detalle", () => {
    const stored = readInviuMovements(`Información de Movimientos: desde 01/01/2024 hasta 27/11/2026
Operación Concertación Liquidación Descripción Monto
Retención 26/07/2024 26/07/2024 Amortización / T2X4 ARS 5.569,94
Retención 17/04/2024 17/04/2024 Movimientos Manuales Genéricos - Retención Impositiva BYMA ARS -52,03
Venta 30/10/2025 30/10/2025 Boleto / 2535418 / VENTA / 0 / PAMP / $ ARS
771.080,58
Ingreso dividendo 17/04/2024 17/04/2024 Dividendo en efectivo / BYMA ARS 232,23`, "c.pdf")!.data.transactions;
    const fresh = readInviuStatement(STATEMENT, "v.pdf")!.data.transactions;
    const dup = alreadyStored(fresh, stored);
    const got = [...dup].map((t) => `${t.type} ${t.symbol} ${t.amount}`).sort();
    expect(got).toEqual(["dividend BYMA 232.23", "sell PAMP 771080.58", "sell T2X4 5569.94", "tax BYMA -52.03"]);
  });
});

describe("estado de cuenta de Inviu en Excel (Reporte de cuenta corriente)", () => {
  const sheet = { name: "Sheet1", rows: [
    ["Reporte de cuenta corriente"],
    ["Busqueda por", "Fecha de liquidación", null, "Cuenta comitente", "244568"],
    ["Rango", "1/1/2024 a 10/1/2027", null, "Cliente", "Nombre Apellido 20123456789"],
    [],
    ["Cuenta Corriente Consolidada"],
    [],
    ["Fecha de Concertación", "Fecha de Liquidación", "Descripción", "Tipo de Operación", "Ticker", "Cantidad VN", "Precio", "Import Bruto", "Importe Neto", "Saldo"],
    ["Disponible - Cartera monetaria"],
    ["PESOS - $"],
    ["10/9/2025", "10/9/2025", "Recibo de Cobro / 321464", "Recibo de Cobro", "- ", "-", 0, 300000, 300000, 300000],
    ["10/9/2025", "11/9/2025", "Boleto / 1953709 / CPRA / 1 / PAMP / $", "CPRA", "PAMP ", 35, 3592.5, -125737.5, -126604.71, 173395.29],
    ["14/8/2025", "14/8/2025", "Boleto / 1675267 / APCOLCON / 0 / $", "APCOLCON", "$ ", "-", 0, -100000, -100000, 73395.29],
    ["14/8/2025", "18/8/2025", "Boleto / 1675268 / APCOLFUT / 4 / $", "APCOLFUT", "$ ", "-", 0, 100500, 100450.5, 173845.79],
    ["4/11/2025", "4/11/2025", "Boleto / 2601867 / VENTA / 0 / S16E6 / $", "VENTA", "S16E6 ", -236261, 1.15666, 273273.65, 272587.74, 446433.53],
    ["-", "-", "Saldo al 10/01/2027", "-", "- ", "-", "-", "-", "-", 446433.53],
    ["Dólar MEP - U$S"],
    ["12/9/2025", "12/9/2025", "Dividendo en efectivo / MSFT", "Dividendo en efectivo", "MSFT ", "-", 0, 0, 4.71, 4.71],
    ["-", "-", "Saldo al 10/01/2027", "-", "- ", "-", "-", "-", "-", 4.71],
    ["Disponible - Instrumentos"],
    ["LT REP ARG CAP V.16/01/26 - S16E6 /9340"],
    ["13/8/2025", "18/8/2025", "Boleto / 1661615 / LIPCOMPRA / 2 / S16E6 / $", "LIPCOMPRA", "S16E6 ", 236261, 1, 236261, -237442.3, 236261],
    ["4/11/2025", "4/11/2025", "Boleto / 2601867 / VENTA / 0 / S16E6 / $", "VENTA", "S16E6 ", -236261, 1.15666, 273273.65, 272587.74, 0],
    ["-", "-", "Saldo al 10/01/2027", "-", "- ", "-", "-", "-", "-", 0],
    ["PAMPA ENERGIA S,A, ESCRIT,  1 - PAMP /457"],
    ["10/9/2025", "11/9/2025", "Boleto / 1953709 / CPRA / 1 / PAMP / $", "CPRA", "PAMP ", 35, 3592.5, 125737.5, -126604.71, 35],
    ["-", "-", "Saldo al 10/01/2027", "-", "- ", "-", "-", "-", "-", 35],
  ] };

  it("se lee con el mismo lector que el PDF, con cantidades y precios", () => {
    const d = readInviuStatementSheets([sheet], "inviu-voucher.xlsx")!;
    expect(d).toMatchObject({ method: "tabular", kind: "transactions", data: { accountName: "Comitente 244568" } });
    const t = d.data.transactions;
    expect(t.find((x) => x.type === "buy" && x.symbol === "PAMP")).toMatchObject({ quantity: 35, price: 3592.5, amount: -126604.71 });
    expect(t.find((x) => x.type === "sell" && x.symbol === "S16E6")).toMatchObject({ quantity: 236261, price: 1.15666 });
    // La licitación sin cobro en la caja del período viene del libro del instrumento.
    expect(t.find((x) => x.type === "buy" && x.symbol === "S16E6")).toMatchObject({ quantity: 236261 });
    expect(t.find((x) => x.type === "deposit")).toMatchObject({ amount: 300000 });
    expect(t.find((x) => x.type === "dividend")).toMatchObject({ symbol: "MSFT", amount: 4.71, currency: "USD" });
    expect(t.filter((x) => /cauci/i.test(x.description ?? ""))).toHaveLength(1);
  });

  it("una planilla cualquiera no se confunde con el estado de cuenta", () => {
    expect(readInviuStatementSheets([{ name: "x", rows: [["Fecha", "Ticker"], ["1/1/2026", "AL30"]] }], "x.xlsx")).toBeNull();
  });
});

describe.skipIf(!existsSync(`${DIR}/voucher.xlsx`))("estado de cuenta real de Inviu en Excel", () => {
  it("se lee sin IA, sin avisos y cierra con los saldos del reporte", async () => {
    const m = await parseDocument(file(`${DIR}/voucher.xlsx`, "inviu-voucher.xlsx"));
    expect(m).toMatchObject({ method: "tabular", kind: "transactions", warnings: [] });
    expect(m.data.transactions.length).toBeGreaterThan(100);
    expect(m.data.transactions.filter((t) => (t.type === "buy" || t.type === "sell") && !t.quantity)).toEqual([]);
  });
});
