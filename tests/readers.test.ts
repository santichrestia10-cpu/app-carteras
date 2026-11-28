import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { sanitize, chunkText } from "../src/lib/import/ai";
import { cleanUp, parseDocument } from "../src/lib/import/pipeline";
import { decodeText, detectFormat, readHtmlTables } from "../src/lib/import/readers";
import type { ParsedDocument } from "../src/lib/model";

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const latin1 = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0))).buffer as ArrayBuffer;
const bytes = (...b: number[]) => Uint8Array.from([...b, ...new Array(32).fill(0)]).buffer as ArrayBuffer;

describe("detección del tipo de archivo por contenido", () => {
  it("reconoce el formato real aunque la extensión diga otra cosa", () => {
    expect(detectFormat("reporte.xls", null, enc("<html><body><table><tr><td>Ticker</td></tr></table></body></html>"))).toBe("html");
    expect(detectFormat("reporte.xls", null, enc("Fecha;Operacion;Monto\n01/02/2026;Compra;100\n02/02/2026;Venta;50"))).toBe("csv");
    expect(detectFormat("resumen.dat", null, enc("%PDF-1.7 ..."))).toBe("pdf");
    expect(detectFormat("viejo.xls", null, bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBe("xls-old");
    expect(detectFormat("foto.pdf", null, bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46))).toBe("image");
    expect(detectFormat("IMG_1.HEIC", null, Uint8Array.from([0, 0, 0, 0x18, ...[..."ftypheic"].map((c) => c.charCodeAt(0)), ...new Array(20).fill(0)]).buffer as ArrayBuffer)).toBe("heic");
    expect(detectFormat("informe.docx", null, bytes(0x50, 0x4b, 0x03, 0x04))).toBe("office");
    expect(detectFormat("datos.xlsx", null, bytes(0x50, 0x4b, 0x03, 0x04))).toBe("xlsx");
  });
  it("decodifica Windows-1252 y UTF-16", () => {
    expect(decodeText(latin1("Descripci\xf3n;A\xf1o"))).toBe("Descripción;Año");
    const u16 = new Uint8Array([0xff, 0xfe, ...[..."Año"].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);
    expect(decodeText(u16.buffer as ArrayBuffer)).toBe("Año");
    expect(decodeText(enc("Descripción"))).toBe("Descripción");
  });
});

describe("planillas en HTML (los .xls de muchos brokers)", () => {
  const html = `<html><head><style>td{mso-number-format:"\\@"}</style></head><body>
    <table><tr><td colspan="5"><b>Tenencia al 27/11/2026</b></td></tr>
    <tr><th>S&iacute;mbolo</th><th>Descripci&oacute;n</th><th>Cantidad</th><th>&Uacute;ltimo precio</th><th>Valorizado</th></tr>
    <tr><td>GGAL</td><td>Grupo Financiero Galicia</td><td>150</td><td>$ 7.250,50</td><td>$ 1.087.575,00</td></tr>
    <tr><td>AL30</td><td>Bono&nbsp;Rep. Argentina 2030</td><td>2.000</td><td>$ 821,50</td><td>$ 1.643.000,00</td></tr>
    </table></body></html>`;
  it("lee las tablas", () => {
    const sheets = readHtmlTables(html);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].rows[1]).toEqual(["Símbolo", "Descripción", "Cantidad", "Último precio", "Valorizado"]);
    expect(sheets[0].rows[3][1]).toBe("Bono Rep. Argentina 2030");
  });
  it("un .xls que es HTML se lee sin IA", async () => {
    const d = await parseDocument({ name: "Tenencia.xls", buffer: latin1(html.replace(/&iacute;/g, "\xed")) });
    expect(d.failed).toBeUndefined();
    expect(d.method).toBe("tabular");
    expect(d.kind).toBe("holdings");
    expect(d.data.asOf).toBe("2026-11-27");
    const by = Object.fromEntries(d.data.holdings.map((h) => [h.symbol, h]));
    expect(by.GGAL.quantity).toBe(150);
    expect(by.GGAL.price).toBeCloseTo(7250.5);
    expect(by.AL30.quantity).toBe(2000);
    expect(by.AL30.marketValue).toBeCloseTo(1643000);
    expect(by.AL30.assetType).toBe("bond");
    // "$" solo con formato argentino: pesos, y se avisa.
    expect(d.data.currency).toBe("ARS");
    expect(d.warnings.join(" ")).toContain("pesos (ARS)");
  });
  it("montos con US$ explícito quedan en dólares y sin signo no se adivina", async () => {
    const usd = await parseDocument({ name: "t.csv", buffer: enc("Ticker;Cantidad;Precio;Valor de mercado\nAAPL;10;US$ 230,00;US$ 2.300,00\nMSFT;5;US$ 450,00;US$ 2.250,00\n") });
    expect(usd.data.currency).toBe("USD");
    expect(usd.warnings.join(" ")).not.toContain("pesos");
    const plain = await parseDocument({ name: "t.csv", buffer: enc("Ticker;Cantidad;Precio;Valor de mercado\nAAPL;10;230,00;2.300,00\nMSFT;5;450,00;2.250,00\n") });
    expect(plain.data.currency).toBe("USD");
    const us = await parseDocument({ name: "t.csv", buffer: enc("Symbol,Quantity,Price,Market Value\nAAPL,10,$230.00,\"$2,300.00\"\nMSFT,5,$450.00,\"$2,250.00\"\n") });
    expect(us.data.currency).toBe("USD");
  });
});

describe("Excel con varias hojas", () => {
  it("combina tenencias y movimientos de hojas distintas", async () => {
    const wb = new ExcelJS.Workbook();
    const a = wb.addWorksheet("Tenencias");
    a.addRows([["Tenencia al 20/11/2026"], [], ["Ticker", "Nombre", "Cantidad", "Precio", "Valor de mercado"], ["AAPL", "Apple Inc", 10, 230, 2300], ["MSFT", "Microsoft Corp", 5, 450, 2250]]);
    const b = wb.addWorksheet("Movimientos");
    b.addRows([["Fecha", "Operación", "Ticker", "Cantidad", "Precio", "Importe"], ["03/11/2026", "Compra", "AAPL", 10, 225, -2250], ["04/11/2026", "Depósito", null, null, null, 5000]]);
    wb.addWorksheet("Notas").addRows([["Generado automáticamente"]]);
    const buf = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
    const d = await parseDocument({ name: "cuenta.xlsx", buffer: buf });
    expect(d.kind).toBe("holdings");
    expect(d.data.holdings).toHaveLength(2);
    expect(d.data.transactions).toHaveLength(2);
    expect(d.data.transactions[0].type).toBe("buy");
    expect(d.data.asOf).toBe("2026-11-20");
  });
});

describe("archivos que no se pueden leer: motivo claro", () => {
  it("vacío, formato viejo, HEIC, Word y desconocido", async () => {
    const msg = async (name: string, buffer: ArrayBuffer) => (await parseDocument({ name, buffer })).failed ?? "";
    expect(await msg("a.xlsx", new ArrayBuffer(0))).toContain("vacío");
    expect(await msg("viejo.xls", bytes(0xd0, 0xcf, 0x11, 0xe0))).toContain(".xlsx");
    expect(await msg("foto.heic", Uint8Array.from([0, 0, 0, 0x18, ...[..."ftypheic"].map((c) => c.charCodeAt(0)), ...new Array(20).fill(0)]).buffer as ArrayBuffer)).toContain("HEIC");
    expect(await msg("nota.docx", bytes(0x50, 0x4b, 0x03, 0x04))).toContain("PDF");
    expect(await msg("roto.xlsx", bytes(0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9))).toContain("No se pudo abrir");
    expect(await msg("x.bin", bytes(1, 2, 3, 4, 5, 6, 7, 8))).toContain("no soportado");
  });
  it("una planilla sin tenencias ni movimientos avisa qué subir", async () => {
    const d = await parseDocument({ name: "x.csv", buffer: enc("Fecha;Operacion;Importe\n") });
    expect(d.kind).toBe("unknown");
    expect(d.failed).toBeTruthy();
  });
});

describe("lectura con IA: limpieza y partes", () => {
  it("corrige o descarta datos sueltos mal formados sin tirar todo", () => {
    const r = sanitize({
      kind: "unknown", currency: "ars", asOf: "27/11/2026",
      holdings: [{ symbol: "ggal", assetType: "accion", quantity: "1.500,5", price: "7.250,50" }, { symbol: "", quantity: 3 }, { symbol: "X" }],
      transactions: [{ date: "2026-11-03", type: "buy", symbol: "aapl", quantity: -10, amount: "-2.250,00" }, { date: "sin fecha", type: "buy" }, { date: "05/11/2026", type: "rara" }],
      warnings: ["ojo", 3, ""],
    });
    expect(r.kind).toBe("holdings");
    expect(r.data.currency).toBe("ARS");
    expect(r.data.asOf).toBe("2026-11-27");
    expect(r.data.holdings).toEqual([expect.objectContaining({ symbol: "GGAL", assetType: "other", quantity: 1500.5, price: 7250.5 })]);
    expect(r.data.transactions).toHaveLength(2);
    expect(r.data.transactions[0]).toEqual(expect.objectContaining({ symbol: "AAPL", quantity: 10, amount: -2250 }));
    expect(r.data.transactions[1]).toEqual(expect.objectContaining({ date: "2026-11-05", type: "other" }));
    expect(r.warnings.join(" ")).toContain("descartaron 3");
  });
  it("parte planillas largas repitiendo los encabezados", () => {
    const lines = ["### Hoja: T", "Ticker | Cantidad | Precio", ...Array.from({ length: 60 }, (_, i) => `SYM${i} | ${i} | 10`)];
    const parts = chunkText(lines.join("\n"), 300, 2);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((p) => p.startsWith("### Hoja: T\nTicker | Cantidad | Precio"))).toBe(true);
    expect(parts.join("\n").match(/SYM\d+ /g)).toHaveLength(60);
  });
});

describe("controles finales", () => {
  it("une posiciones repetidas y saca movimientos futuros", () => {
    const doc: ParsedDocument = { fileName: "x", kind: "holdings", method: "ai", warnings: [], data: {
      currency: "USD", asOf: "2026-11-27", cash: null,
      holdings: [{ symbol: "aapl", assetType: "stock", quantity: 5, marketValue: 100 }, { symbol: "AAPL", assetType: "stock", quantity: 3, marketValue: 60 }, { symbol: "ZERO", assetType: "stock", quantity: 0 }],
      transactions: [{ date: "2026-11-20", type: "buy", symbol: "AAPL", amount: -100 }, { date: "2026-12-05", type: "buy", symbol: "AAPL", amount: -100 }],
    } };
    const out = cleanUp(doc, "2026-11-27");
    expect(out.data.holdings).toEqual([expect.objectContaining({ symbol: "AAPL", quantity: 8, marketValue: 160 })]);
    expect(out.data.transactions).toHaveLength(1);
    expect(out.warnings.join(" ")).toContain("fecha futura");
  });
});
