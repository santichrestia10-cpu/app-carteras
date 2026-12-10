/**
 * Recibe uno o varios archivos subidos y devuelve un lote listo para revisar:
 * lee cada archivo (lector tabular o IA), los combina y los compara con el
 * estado actual de la cartera.
 */
import { AppExportSchema, CanonicalImportSchema, type CanonicalImport, type Holding, type ParsedDocument, type Transaction } from "../model";
import { txKey } from "../keys";
export { txKey };
import { aiAvailable, aiErrorMessage, chunkText, extractWithAi, PendingRead, ReadError, type ReadOpts } from "./ai";
import { decodeText, detectFormat, readTabular, sheetsToText, type Sheet } from "./readers";
import { guessPlatform, parseSheets, quality } from "./tabular";
export { chunkText };
import { canonSymbol, dedupeAcrossDocuments, markInternalTransfers } from "./dedupe";
import { readMercadoPagoReport } from "./mercadoPago";
import { selfCheck } from "./check";
import { readBinanceLedger, readBinanceStatement, STABLE } from "./binance";
import { readInviuMovements, readInviuStatement, readInviuStatementSheets } from "./inviu";
import { byDateThenInflows } from "../reconcile";

export interface UploadedFile {
  name: string;
  type?: string | null;
  buffer: ArrayBuffer;
}

function toBase64(buf: ArrayBuffer): string {
  return Buffer.from(buf).toString("base64");
}

/**
 * Un corte no puede tener fecha futura (algunos brokers informan la fecha de
 * liquidación, unos días después). En ese caso se usa la fecha del nombre del
 * archivo o la de hoy.
 */
export function fixFutureDate(doc: ParsedDocument, today = new Date().toISOString().slice(0, 10)): ParsedDocument {
  const asOf = doc.data.asOf;
  if (!asOf || asOf <= today) return doc;
  const m = doc.fileName.match(/(20\d{2})[-_.](\d{2})[-_.](\d{2})/);
  const fromName = m && `${m[1]}-${m[2]}-${m[3]}` <= today ? `${m[1]}-${m[2]}-${m[3]}` : null;
  const fixed = fromName ?? today;
  const f = (d: string) => d.split("-").reverse().join("/");
  return { ...doc, data: { ...doc.data, asOf: fixed }, warnings: [...doc.warnings, `El documento tenía fecha ${f(asOf)}, que es futura; se usó ${f(fixed)}.`] };
}

/** Versión de los lectores: al cambiarla, lo ya leído y guardado en caché se vuelve a leer. */
export const PARSER_VERSION = "2026-12-10a";

function failed(fileName: string, message: string, method: "tabular" | "ai" = "tabular"): ParsedDocument {
  return { fileName, kind: "unknown", method, data: emptyImport(), warnings: [message], failed: message };
}

/**
 * Lee un archivo y lo deja en el formato canónico. Nunca tira error: si no se
 * puede leer, devuelve el documento como "no reconocido" con el motivo y qué hacer.
 */
export async function parseDocument(file: UploadedFile, opts: ReadOpts = {}): Promise<ParsedDocument> {
  let doc: ParsedDocument;
  try {
    doc = await readDocument(file, opts);
  } catch (e) {
    if (e instanceof PendingRead) throw e;
    return failed(file.name, e instanceof ReadError ? e.message : aiErrorMessage(e), "ai");
  }
  // Un reporte anual de billetera puede traer solo el saldo: sirve igual, como punto de partida.
  if (doc.kind !== "unknown" && !doc.data.holdings.length && !doc.data.transactions.length && !doc.history?.length && !doc.period) {
    return failed(file.name, "No encontramos tenencias ni movimientos en este archivo. Fijate que sea el reporte de tenencias, de movimientos o de resultados de la cuenta.", doc.method);
  }
  doc = cleanUp(fixFutureDate(doc));
  const { data, dropped } = dropRepos(doc.data);
  if (dropped) {
    const note = !data.transactions.length && !data.holdings.length
      ? "Solo tenía cauciones: no hay movimientos para guardar (su resultado ya está en el saldo de pesos de las tenencias)."
      : `Se omitieron ${dropped} movimientos de cauciones: su resultado ya está en el saldo de pesos de las tenencias.`;
    doc = { ...doc, data, warnings: [note, ...doc.warnings] };
  }
  // Lo que leyó la IA tiene que cerrar consigo mismo; si no, se avisa como algo a revisar.
  if (doc.method === "ai") doc = { ...doc, warnings: [...selfCheck(doc), ...doc.warnings] };
  return doc;
}

/** Controles finales, iguales para cualquier lector: datos imposibles se corrigen o se avisan. */
export function cleanUp(doc: ParsedDocument, today = new Date().toISOString().slice(0, 10)): ParsedDocument {
  const warnings = [...doc.warnings];
  const bySymbol = new Map<string, Holding>();
  let zero = 0;
  for (const h of doc.data.holdings) {
    const symbol = canonSymbol(h.symbol);
    if (!symbol || !Number.isFinite(h.quantity) || (h.quantity === 0 && !h.marketValue)) { zero++; continue; }
    const cur = bySymbol.get(symbol);
    if (!cur) { bySymbol.set(symbol, { ...h, symbol }); continue; }
    // Misma posición en dos filas: se suman.
    const sum = (a?: number | null, b?: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));
    bySymbol.set(symbol, { ...cur, quantity: cur.quantity + h.quantity, marketValue: sum(cur.marketValue, h.marketValue), costBasis: sum(cur.costBasis, h.costBasis) });
  }
  if (zero) warnings.push(`Se ignoraron ${zero} posición(es) sin cantidad.`);
  const future = doc.data.transactions.filter((t) => t.date > today).length;
  // Compras o ventas sin importe ni cantidad (filas en cero) no dicen nada: se sacan.
  const emptyTrade = (t: Transaction) => (t.type === "buy" || t.type === "sell") && Math.abs(t.amount ?? 0) < 0.005 && !t.quantity;
  const transactions = doc.data.transactions
    .filter((t) => t.date <= today && t.date >= "1990-01-01" && !emptyTrade(t))
    .map((t) => (t.symbol ? { ...t, symbol: canonSymbol(t.symbol) } : t));
  if (future) warnings.push(`Se ignoraron ${future} movimiento(s) con fecha futura (todavía no se liquidaron).`);
  // Stablecoins (USDT, USDC…): son dólares líquidos, no una cripto que sube o baja.
  const holdings = [...bySymbol.values()].map((h) => (STABLE.has(h.symbol) && h.assetType !== "cash"
    ? { ...h, assetType: "cash" as const, currency: "USD", price: 1, marketValue: h.marketValue ?? h.quantity } : h));
  const noValue = holdings.filter((h) => h.assetType !== "cash" && h.price == null && h.marketValue == null).length;
  if (noValue) warnings.push(`${noValue} posición(es) no traen precio ni valor: se van a valuar con la cotización en vivo, si existe.`);
  return { ...doc, data: { ...doc.data, holdings, transactions }, warnings };
}

function imageType(buffer: ArrayBuffer): "image/png" | "image/jpeg" | "image/webp" | "image/gif" {
  const b = new Uint8Array(buffer, 0, 12);
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49) return "image/webp";
  return "image/jpeg";
}

/** Texto de las planillas en partes, repitiendo los encabezados de cada hoja en cada parte. */
function sheetChunks(sheets: Sheet[]): string[] {
  return sheets.flatMap((s) => {
    const text = sheetsToText([s]);
    return text.length > 9000 ? chunkText(text, 6500, 14) : [text];
  }).filter((t) => t.split("\n").length > 1);
}

async function readDocument(file: UploadedFile, opts: ReadOpts = {}): Promise<ParsedDocument> {
  if (!file.buffer.byteLength) return failed(file.name, "El archivo está vacío. Volvé a descargarlo de tu broker.");
  const fmt = detectFormat(file.name, file.type, file.buffer);

  if (fmt === "xlsx" || fmt === "csv" || fmt === "html") {
    let sheets: Sheet[];
    try {
      sheets = await readTabular(file.name, file.buffer);
    } catch {
      return failed(file.name, "No se pudo abrir la planilla: puede estar dañada o protegida con contraseña. Abrila, guardala de nuevo como .xlsx (o CSV) y subila otra vez.");
    }
    sheets = sheets.filter((s) => s.rows.some((r) => r?.some((c) => c != null && c !== "")));
    if (!sheets.length) return failed(file.name, "La planilla está vacía.");
    // Historial de transacciones de Binance: lector propio.
    const binance = readBinanceLedger(sheets, file.name);
    if (binance) return binance;
    // Estado de cuenta de Inviu en Excel: mismo lector que el PDF.
    const inviu = readInviuStatementSheets(sheets, file.name);
    if (inviu) return inviu;
    const platform = guessPlatform(sheets);
    const res = parseSheets(sheets, file.name);
    const tabular: ParsedDocument | null = res && { fileName: file.name, kind: res.kind, method: "tabular", data: { ...res.data, platform: res.data.platform ?? platform }, warnings: res.warnings };
    const score = res ? quality(res.data) : 0;
    if (tabular && (score >= 0.6 || !aiAvailable())) {
      return score < 0.6 ? { ...tabular, warnings: ["La planilla se leyó con dudas: revisá bien los datos antes de confirmar.", ...tabular.warnings] } : tabular;
    }
    if (!aiAvailable()) return failed(file.name, "No se reconoció la estructura de la planilla. Probá con el reporte de tenencias o movimientos tal como lo descarga tu broker.");
    // La lectura fija no alcanzó (o quedó con dudas): segunda lectura con IA, y se usa la mejor.
    try {
      const ai = await extractWithAi({ fileName: file.name, chunks: sheetChunks(sheets) }, opts);
      const aiDoc: ParsedDocument = { fileName: file.name, method: "ai", ...ai, data: { ...ai.data, platform: ai.data.platform ?? platform, fx: res?.data.fx ?? null } };
      return tabular && score >= quality(ai.data) ? tabular : aiDoc;
    } catch (e) {
      if (e instanceof PendingRead) throw e;
      if (tabular) return { ...tabular, warnings: ["La planilla se leyó con dudas: revisá bien los datos antes de confirmar.", ...tabular.warnings] };
      throw e;
    }
  }
  if (fmt === "pdf") {
    // PDF con texto: se lee por partes en paralelo (los resúmenes largos no entran en una
    // sola respuesta). Escaneado o sin texto: la IA mira el documento entero.
    const pdf = await pdfPages(file.buffer);
    if (pdf.locked) return failed(file.name, "El PDF está protegido con contraseña. Guardalo sin contraseña (Imprimir → Guardar como PDF) o subí capturas de pantalla.", "ai");
    const text = pdf.pages.join("\n");
    // Reportes con lector propio (sin IA): más rápido y sin errores de lectura.
    const own = readMercadoPagoReport(text, file.name) ?? readBinanceStatement(text, file.name) ?? readInviuStatement(text, file.name) ?? readInviuMovements(text, file.name);
    if (own) return own;
    if (text.trim().length > 300) {
      const ai = await extractWithAi({ fileName: file.name, text }, opts);
      return { fileName: file.name, method: "ai", ...ai };
    }
    if (pdf.pages.length > 90 || file.buffer.byteLength > 25 * 1024 * 1024) return failed(file.name, "El PDF es una imagen escaneada demasiado larga para leerla de una vez. Subilo por partes o descargá el reporte en Excel.", "ai");
    const ai = await extractWithAi({ fileName: file.name, pdfBase64: toBase64(file.buffer) });
    return { fileName: file.name, method: "ai", ...ai };
  }
  if (fmt === "image") {
    const ai = await extractWithAi({ fileName: file.name, image: { base64: toBase64(file.buffer), mediaType: imageType(file.buffer) } });
    return { fileName: file.name, method: "ai", ...ai };
  }
  if (fmt === "json") {
    // Archivo de migración propio o datos ya en formato canónico: no hace falta IA.
    try {
      const json = JSON.parse(decodeText(file.buffer));
      const app = AppExportSchema.safeParse(json);
      if (app.success) {
        const d = app.data.import;
        return { fileName: file.name, kind: d.holdings.length ? "holdings" : "transactions", method: "tabular", data: d, warnings: [], history: app.data.history };
      }
      const canon = CanonicalImportSchema.safeParse(json);
      if (canon.success && (canon.data.holdings.length || canon.data.transactions.length)) return { fileName: file.name, kind: canon.data.holdings.length ? "holdings" : "transactions", method: "tabular", data: canon.data, warnings: [] };
    } catch {
      // No es JSON válido: se intenta con IA abajo.
    }
  }
  if (fmt === "json" || fmt === "text") {
    const ai = await extractWithAi({ fileName: file.name, text: decodeText(file.buffer).slice(0, 400_000) }, opts);
    return { fileName: file.name, method: "ai", ...ai };
  }
  if (fmt === "heic") return failed(file.name, "La foto está en formato HEIC, que no se puede leer. Sacá una captura de pantalla o elegí la foto desde la galería (se convierte sola a JPG).");
  if (fmt === "xls-old") return failed(file.name, "Es un Excel de formato antiguo (.xls) o protegido con contraseña. Abrilo y guardalo como .xlsx, o descargá el reporte en CSV o PDF.");
  if (fmt === "office") return failed(file.name, "Es un documento de Word u otro formato que no se puede leer. Exportalo a PDF y subí el PDF.");
  return failed(file.name, "Tipo de archivo no soportado. Usá Excel (.xlsx), CSV, PDF o una foto o captura (JPG, PNG).");
}

async function pdfPages(buffer: ArrayBuffer): Promise<{ pages: string[]; locked: boolean }> {
  try {
    const { getDocumentProxy, extractText } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer.slice(0)));
    const { text } = await extractText(pdf, { mergePages: false });
    return { pages: text as string[], locked: false };
  } catch (e) {
    const err = e as { name?: string; message?: string };
    return { pages: [], locked: /password/i.test(`${err.name} ${err.message}`) };
  }
}

const REPO = /(caucion|colocacion|repurchase|apcolfut|apcolcon|\bpase\b)/;
const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * Cauciones y pases: cada día sale el capital y vuelve con intereses. Listarlos
 * uno por uno llena la cuenta de ruido y, si falta una punta, distorsiona el
 * efectivo. Su resultado ya está en el saldo del corte, así que no se guardan.
 */
export function dropRepos(data: CanonicalImport): { data: CanonicalImport; dropped: number } {
  // El interés ya calculado de una caución (lectores propios) sí se conserva.
  const keep = data.transactions.filter((t) => t.type === "tax" || t.type === "fee" || (t.type === "interest" && /^inter[eé]s/i.test(t.description ?? "")) || !REPO.test(plain(`${t.description} ${t.symbol ?? ""}`)));
  return { data: { ...data, transactions: keep }, dropped: data.transactions.length - keep.length };
}

export function emptyImport(): CanonicalImport {
  return { platform: null, accountName: null, currency: "USD", asOf: null, holdings: [], transactions: [], cash: null, fx: null };
}


/**
 * Combina los documentos de una carga. Las tenencias salen del documento de
 * tenencias más reciente; los costos se completan con el de lotes/resultados;
 * los movimientos se suman sin duplicar.
 */
export function mergeDocuments(docs: ParsedDocument[]): CanonicalImport {
  const out = emptyImport();
  const gainDocs = docs.filter((d) => d.kind === "gains");
  // Qué documento manda en las tenencias: primero el más reciente; a igual fecha,
  // el de tenencias sobre el de costos, y este sobre un resumen de saldos (que
  // suele traer solo totales). Un documento sin posiciones (solo efectivo) nunca manda.
  const RANK: Partial<Record<string, number>> = { holdings: 3, gains: 2, statement: 1 };
  const positions = (d: ParsedDocument) => d.data.holdings.filter((h) => h.assetType !== "cash").length;
  const primary = docs
    .filter((d) => RANK[d.kind] && positions(d) > 0)
    .sort((a, b) => (b.data.asOf ?? "").localeCompare(a.data.asOf ?? "") || RANK[b.kind]! - RANK[a.kind]! || positions(b) - positions(a))[0];

  const map = new Map<string, Holding>();
  if (primary) primary.data.holdings.forEach((h) => map.set(h.symbol, { ...h }));
  // Varias tenencias del mismo día (ej. varias capturas de una lista larga) se completan
  // entre sí: se agregan las posiciones que al documento principal le faltan.
  if (primary?.kind === "holdings") {
    for (const d of docs) {
      if (d === primary || d.kind !== "holdings") continue;
      if (d.data.asOf && primary.data.asOf && d.data.asOf !== primary.data.asOf) continue;
      for (const h of d.data.holdings) if (!map.has(h.symbol)) map.set(h.symbol, { ...h });
    }
  }
  for (const g of gainDocs) {
    if (g === primary) continue;
    for (const h of g.data.holdings) {
      const cur = map.get(h.symbol);
      if (cur && cur.costBasis == null && h.costBasis != null && Math.abs(h.quantity - cur.quantity) < 1e-6) cur.costBasis = h.costBasis;
      // Los códigos de efectivo cambian entre reportes (FORS / MMFFORS): no se suman.
    }
  }
  // Si el documento principal no trae costos pero otro sí, por símbolo y cantidad.
  for (const d of docs) {
    if (d === primary) continue;
    for (const h of d.data.holdings) {
      const cur = map.get(h.symbol);
      if (cur && cur.costBasis == null && h.costBasis != null && Math.abs(h.quantity - cur.quantity) < 1e-6) cur.costBasis = h.costBasis;
    }
  }
  out.holdings = [...map.values()];

  // La misma operación contada en dos documentos con distinto detalle se deja una sola vez.
  const unique = dedupeAcrossDocuments(docs.map((d) => d.data.transactions)).lists;
  // El mismo movimiento en dos documentos (ej. un reporte anual y uno trimestral que se pisan)
  // se cuenta una vez. Dos movimientos idénticos dentro de un mismo documento son válidos
  // (dos pagos iguales el mismo día): se conservan tantos como tenga el documento que más trae.
  const kept = new Map<string, number>();
  const all: Transaction[] = [];
  for (const list of unique) {
    const local = new Map<string, number>();
    for (const t of list) {
      const k = txKey(t);
      const n = (local.get(k) ?? 0) + 1;
      local.set(k, n);
      if (n <= (kept.get(k) ?? 0)) continue;
      kept.set(k, n);
      all.push(t);
    }
  }
  out.transactions = markInternalTransfers(all).transactions.sort(byDateThenInflows);

  const ref = primary ?? docs[0];
  out.platform = docs.map((d) => d.data.platform).find(Boolean) ?? null;
  out.accountName = docs.map((d) => d.data.accountName).find(Boolean) ?? null;
  out.currency = ref?.data.currency ?? "USD";
  out.fx = docs.map((d) => d.data.fx).find((x) => x && Object.keys(x).length) ?? null;
  out.asOf = primary?.data.asOf ?? out.transactions.at(-1)?.date ?? null;
  out.cash = primary ? out.holdings.filter((h) => h.assetType === "cash").reduce((s, h) => s + (h.marketValue ?? h.quantity), 0) : null;
  return out;
}
