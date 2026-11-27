/**
 * Recibe uno o varios archivos subidos y devuelve un lote listo para revisar:
 * lee cada archivo (lector tabular o IA), los combina y los compara con el
 * estado actual de la cartera.
 */
import { AppExportSchema, CanonicalImportSchema, type CanonicalImport, type Holding, type ParsedDocument } from "../model";
import { txKey } from "../keys";
export { txKey };
import { aiAvailable, extractWithAi } from "./ai";
import { detectFormat, readTabular, sheetsToText } from "./readers";
import { guessPlatform, parseSheets } from "./tabular";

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

export async function parseDocument(file: UploadedFile): Promise<ParsedDocument> {
  const doc = fixFutureDate(await readDocument(file));
  const before = doc.data.transactions.length;
  const data = collapseRepos(doc.data);
  if (before && !data.transactions.length && !data.holdings.length) {
    return { ...doc, data, warnings: [...doc.warnings, "Solo tenía cauciones sin importe de efectivo: no hay movimientos para guardar. Sus intereses salen del PDF de movimientos."] };
  }
  return { ...doc, data };
}

async function readDocument(file: UploadedFile): Promise<ParsedDocument> {
  const fmt = detectFormat(file.name, file.type);
  if (fmt === "xlsx" || fmt === "csv") {
    const sheets = await readTabular(file.name, file.buffer);
    const platform = guessPlatform(sheets);
    const res = parseSheets(sheets, file.name);
    if (res) {
      return { fileName: file.name, kind: res.kind, method: "tabular", data: { ...res.data, platform: res.data.platform ?? platform }, warnings: res.warnings };
    }
    if (!aiAvailable()) {
      return { fileName: file.name, kind: "unknown", method: "tabular", data: emptyImport(), warnings: ["No se reconoció la estructura de la planilla y la lectura con IA no está configurada."] };
    }
    const ai = await extractWithAi({ fileName: file.name, text: sheetsToText(sheets) });
    return { fileName: file.name, method: "ai", ...ai, data: { ...ai.data, platform: ai.data.platform ?? platform } };
  }
  if (fmt === "pdf") {
    // PDF con texto: se lee por partes en paralelo (los resúmenes largos no entran
    // en una sola respuesta). Escaneado o sin texto: la IA mira el documento entero.
    const pages = await pdfPages(file.buffer);
    if (pages.join("").trim().length > 300) {
      const chunks = chunkPages(pages, 6500);
      const parts = await Promise.all(chunks.map((text, i) => extractWithAi({ fileName: `${file.name} (parte ${i + 1} de ${chunks.length})`, text })));
      return { fileName: file.name, method: "ai", ...combineParts(parts) };
    }
    const ai = await extractWithAi({ fileName: file.name, pdfBase64: toBase64(file.buffer) });
    return { fileName: file.name, method: "ai", ...ai };
  }
  if (fmt === "image") {
    const ext = file.name.toLowerCase().split(".").pop();
    const mediaType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
    const ai = await extractWithAi({ fileName: file.name, image: { base64: toBase64(file.buffer), mediaType } });
    return { fileName: file.name, method: "ai", ...ai };
  }
  if (fmt === "text" && file.name.toLowerCase().endsWith(".json")) {
    // Archivo de migración propio o datos ya en formato canónico: no hace falta IA.
    try {
      const json = JSON.parse(new TextDecoder().decode(file.buffer));
      const app = AppExportSchema.safeParse(json);
      if (app.success) {
        const d = app.data.import;
        return { fileName: file.name, kind: d.holdings.length ? "holdings" : "transactions", method: "tabular", data: d, warnings: [], history: app.data.history };
      }
      const canon = CanonicalImportSchema.safeParse(json);
      if (canon.success) return { fileName: file.name, kind: canon.data.holdings.length ? "holdings" : "transactions", method: "tabular", data: canon.data, warnings: [] };
    } catch {
      // No es JSON válido: se intenta con IA abajo.
    }
  }
  if (fmt === "text") {
    const ai = await extractWithAi({ fileName: file.name, text: new TextDecoder().decode(file.buffer).slice(0, 200_000) });
    return { fileName: file.name, method: "ai", ...ai };
  }
  return { fileName: file.name, kind: "unknown", method: "tabular", data: emptyImport(), warnings: ["Tipo de archivo no soportado. Usá Excel, CSV, PDF o una imagen."] };
}

async function pdfPages(buffer: ArrayBuffer): Promise<string[]> {
  try {
    const { getDocumentProxy, extractText } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer.slice(0)));
    const { text } = await extractText(pdf, { mergePages: false });
    return text as string[];
  } catch {
    return [];
  }
}

/** Agrupa páginas hasta un tamaño aproximado de texto por parte. */
export function chunkPages(pages: string[], maxChars: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const p of pages) {
    if (cur && cur.length + p.length > maxChars) { out.push(cur); cur = ""; }
    cur += (cur ? "\n\n" : "") + p;
  }
  if (cur) out.push(cur);
  return out;
}

type AiPart = Awaited<ReturnType<typeof extractWithAi>>;

/** Une las partes leídas de un mismo documento. */
export function combineParts(parts: AiPart[]): AiPart {
  const data = emptyImport();
  for (const p of parts) {
    data.holdings.push(...p.data.holdings);
    data.transactions.push(...p.data.transactions);
    data.platform ??= p.data.platform ?? null;
    data.accountName ??= p.data.accountName ?? null;
    if (p.data.asOf && (!data.asOf || p.data.asOf > data.asOf)) data.asOf = p.data.asOf;
    if (p.data.cash != null) data.cash = (data.cash ?? 0) + p.data.cash;
  }
  data.currency = parts.find((p) => p.data.currency)?.data.currency ?? "USD";
  const kinds = parts.map((p) => p.kind);
  const kind = data.holdings.some((h) => h.assetType !== "cash") ? (kinds.includes("gains") && !kinds.includes("holdings") ? "gains" : "holdings")
    : data.transactions.length ? "transactions" : kinds.find((k) => k !== "unknown") ?? "unknown";
  return { kind, data: collapseRepos(data), warnings: [...new Set(parts.flatMap((p) => p.warnings))] };
}

const REPO = /(caucion|colocacion|repurchase|apcolfut|apcolcon|\bpase\b)/;
const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Cauciones y pases: cada día sale el capital y vuelve con intereses. Listarlos
 * uno por uno llena la cuenta de ruido; lo que importa es la ganancia. Se
 * reemplazan por un interés por mes y moneda (lo que volvió menos lo que salió).
 */
export function collapseRepos(data: CanonicalImport): CanonicalImport {
  const keep: CanonicalImport["transactions"] = [];
  const months = new Map<string, { date: string; amount: number; currency: string | null; n: number }>();
  for (const t of data.transactions) {
    if (!REPO.test(plain(`${t.description} ${t.symbol ?? ""}`)) || t.type === "tax" || t.type === "fee") { keep.push(t); continue; }
    if (t.amount == null) continue;
    const key = `${t.date.slice(0, 7)}|${t.currency ?? ""}`;
    const m = months.get(key) ?? { date: t.date, amount: 0, currency: t.currency ?? null, n: 0 };
    m.amount += t.amount;
    m.n++;
    if (t.date > m.date) m.date = t.date;
    months.set(key, m);
  }
  for (const m of months.values()) {
    if (Math.abs(m.amount) < 0.005) continue;
    keep.push({ date: m.date, type: "interest", symbol: null, quantity: null, price: null, fees: null, amount: Math.round(m.amount * 100) / 100, currency: m.currency, description: `Cauciones del mes (neto de ${m.n} movimientos)` });
  }
  keep.sort((a, b) => a.date.localeCompare(b.date));
  return { ...data, transactions: keep };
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

  const seen = new Set<string>();
  for (const d of docs) {
    for (const t of d.data.transactions) {
      const k = txKey(t);
      if (seen.has(k)) continue;
      seen.add(k);
      out.transactions.push(t);
    }
  }
  out.transactions.sort((a, b) => a.date.localeCompare(b.date));

  const ref = primary ?? docs[0];
  out.platform = docs.map((d) => d.data.platform).find(Boolean) ?? null;
  out.accountName = docs.map((d) => d.data.accountName).find(Boolean) ?? null;
  out.currency = ref?.data.currency ?? "USD";
  out.fx = docs.map((d) => d.data.fx).find((x) => x && Object.keys(x).length) ?? null;
  out.asOf = primary?.data.asOf ?? out.transactions.at(-1)?.date ?? null;
  out.cash = primary ? out.holdings.filter((h) => h.assetType === "cash").reduce((s, h) => s + (h.marketValue ?? h.quantity), 0) : null;
  return out;
}
