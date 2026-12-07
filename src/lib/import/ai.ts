/**
 * Lector con IA para lo que el lector tabular no entiende: PDF, fotos de
 * resúmenes o planillas con formatos raros. Usa la API de Claude con una
 * herramienta cuyo esquema es el formato canónico, así la respuesta siempre
 * llega estructurada. Solo corre en el servidor.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ASSET_TYPES, TX_TYPES, type AssetType, type CanonicalImport, type DocumentKind, type Holding, type Transaction, type TxType } from "../model";
import { parseDate, parseNumber } from "./normalize";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";

const TOOL = {
  name: "guardar_cartera",
  description: "Guarda los datos de cartera de inversión extraídos del documento en el formato canónico.",
  input_schema: {
    type: "object" as const,
    properties: {
      kind: { type: "string", enum: ["holdings", "transactions", "gains", "statement", "unknown"], description: "Qué contiene el documento principalmente." },
      platform: { type: ["string", "null"], description: "Broker, banco o plataforma que emitió el documento." },
      accountName: { type: ["string", "null"] },
      currency: { type: "string", description: "Moneda base, código ISO (USD, ARS…)." },
      asOf: { type: ["string", "null"], description: "Fecha de las tenencias, yyyy-mm-dd." },
      cash: { type: ["number", "null"], description: "Efectivo disponible si se informa aparte." },
      holdings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            symbol: { type: "string", description: "Ticker o código del instrumento." },
            name: { type: ["string", "null"] },
            assetType: { type: "string", enum: [...ASSET_TYPES] },
            quantity: { type: "number", description: "Cantidad total. Para efectivo, el monto." },
            price: { type: ["number", "null"] },
            marketValue: { type: ["number", "null"] },
            costBasis: { type: ["number", "null"], description: "Costo total de la posición, no unitario." },
            currency: { type: ["string", "null"] },
          },
          required: ["symbol", "assetType", "quantity"],
        },
      },
      transactions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            date: { type: "string", description: "yyyy-mm-dd" },
            type: { type: "string", enum: [...TX_TYPES] },
            symbol: { type: ["string", "null"] },
            quantity: { type: ["number", "null"], description: "Siempre positiva." },
            price: { type: ["number", "null"] },
            fees: { type: ["number", "null"] },
            amount: { type: ["number", "null"], description: "Efecto en el efectivo: negativo si sale plata (compras, retiros, impuestos), positivo si entra." },
            currency: { type: ["string", "null"] },
            description: { type: ["string", "null"] },
          },
          required: ["date", "type"],
        },
      },
      warnings: { type: "array", items: { type: "string" }, description: "Dudas o datos que no se pudieron leer, en español." },
    },
    required: ["kind", "currency", "holdings", "transactions", "warnings"],
  },
};

const INSTRUCTIONS = `Sos un lector de documentos de inversión. Extraé del documento las tenencias
(posiciones con cantidad, precio, valor y costo si figuran) y los movimientos (compras, ventas,
dividendos, intereses, impuestos, comisiones, aportes, retiros, splits, transferencias).
Reglas:
- No inventes datos: si algo no figura, dejalo en null.
- Si el documento tiene filas de resumen por instrumento y filas por lote, usá una sola posición por instrumento.
- Números: interpretá bien el formato (1.234,56 o 1,234.56). Fechas en yyyy-mm-dd.
- Efectivo, money market y saldos en moneda van como assetType "cash".
- Monedas: un mismo documento puede mezclar monedas (ej. pesos y dólares). Poné en "currency" de cada
  posición y de cada movimiento la moneda en que está expresado ESE monto (ARS, USD…). No conviertas nada.
- asOf es la fecha de las tenencias o de emisión del reporte, nunca una fecha de liquidación futura.
- Cauciones, pases y colocaciones de corto plazo (colocación y su vencimiento) van como type "other",
  sin symbol ni quantity, con su importe y la palabra "Caución" en la descripción.
- En brokers argentinos, una "Renta" o "Dividendo" con importe negativo en otra moneda es una retención: type "tax".
- Si el documento informa un tipo de cambio (ej. "TC USD MEP"), anotalo en warnings con su valor.
- Anotá en warnings todo lo que no estés seguro de haber leído bien.
- "amount" es SIEMPRE el efecto final en el efectivo: en una compra, el valor de lo comprado MÁS la comisión, en negativo;
  en una venta, lo cobrado MENOS la comisión. Si el documento muestra por separado el producto y la comisión, sumalos en
  "amount" y poné la comisión también en "fees".
- "description" en español y corta (ej. "Compra MELI", "Dividendo MSFT"); nunca el nombre del tipo en inglés.
- Criptomonedas: usá el ticker base como symbol (BTC, ETH), no el par ("BTC.USD-PAXOS" → "BTC"), con la cantidad
  con todos los decimales que muestre el documento.
- Si el documento muestra el total de una orden y también sus ejecuciones parciales, cargá solo el total de la orden.
- No cargues filas con cantidad 0 e importe 0.
- Traspasos internos entre subcuentas del mismo titular (ej. "Transferencia del sistema" a una subcuenta) van como
  type "other" con "Movimiento interno" en la descripción, cada pata con su importe.
- Si recibís una parte de un documento, extraé solo lo que está en esa parte y no lo menciones en warnings.
- Transferencias de dinero entre cuentas (traspaso de saldo, transferencia recibida/enviada de efectivo)
  son "deposit" o "withdrawal". "transfer_in"/"transfer_out" es solo para títulos (acciones, bonos).
- La fecha de cada movimiento es la de concertación (la primera), también en cauciones.
- Fondos comunes y billeteras (ej. Mercado Pago): "Suscripción de cuotapartes" es type "buy" (importe negativo) y
  "Rescate de cuotapartes" es "sell" (importe positivo), con quantity = cuotapartes, price = valor de la cuotaparte y
  symbol = nombre del fondo. Los "Rendimientos obtenidos" de cada día van como "interest". Conservá en "description"
  las palabras "Suscripción", "Rescate" o "Rendimientos" tal como figuran.
- Cargá TODAS las filas de la tabla de movimientos, también las del primer y el último día del período: no las
  confundas con el saldo inicial o final ni las saltees por estar junto al encabezado.
- Descripciones cortas (hasta 60 caracteres). Omití campos que no tengan dato.
Respondé con el objeto JSON pedido.`;

export interface AiInput {
  fileName: string;
  /** PDF o imagen en base64, o texto ya extraído de una planilla o PDF. */
  pdfBase64?: string;
  image?: { base64: string; mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif" };
  text?: string;
  /** Partes de un texto largo ya cortadas (cada una se lee por separado y en paralelo). */
  chunks?: string[];
}

export interface AiResult { kind: DocumentKind; data: CanonicalImport; warnings: string[] }

/** Error de lectura con un mensaje pensado para mostrarle al usuario. */
export class ReadError extends Error {}

/** La lectura por etapas no terminó en este pedido: ya hay `done` de `total` partes leídas y guardadas. */
export class PendingRead extends Error {
  constructor(public done: number, public total: number) { super(`Leídas ${done} de ${total} partes`); }
}

/** Dónde se guarda cada parte leída de un documento largo, para seguir en otro pedido. */
export interface PartStore {
  get(total: number): Promise<Map<number, AiResult>>;
  set(idx: number, total: number, result: AiResult): Promise<void>;
}

export interface ReadOpts {
  store?: PartStore;
  /** Momento (Date.now()) hasta el que se pueden empezar partes nuevas en este pedido. */
  deadline?: number;
}

export function aiAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

/** Traduce un error de la API de IA a algo que el usuario pueda entender y resolver. */
export function aiErrorMessage(e: unknown): string {
  if (e instanceof ReadError) return e.message;
  const err = e as { status?: number; message?: string; name?: string };
  const msg = (err.message ?? "").toLowerCase();
  if (msg.includes("credit balance") || msg.includes("billing")) return "Se agotó el crédito de la lectura con IA. Mientras tanto, subí el archivo en Excel o CSV.";
  if (err.status === 401 || err.status === 403) return "La lectura con IA no está bien configurada. Mientras tanto, subí el archivo en Excel o CSV.";
  if (msg.includes("password")) return "El PDF está protegido con contraseña. Guardalo sin contraseña (Imprimir → Guardar como PDF) o subí una captura.";
  if (err.status === 413 || msg.includes("too large") || msg.includes("exceeds") || msg.includes("maximum of") || msg.includes("too long")) return "El archivo es demasiado grande para leerlo de una vez. Subilo por partes (por ejemplo, por año) o en Excel.";
  if (err.status === 429 || err.status === 529 || (err.status ?? 0) >= 500) return "El servicio de lectura está saturado en este momento. Probá de nuevo en un minuto.";
  if (err.name?.includes("Timeout") || msg.includes("timeout") || msg.includes("timed out")) return "La lectura tardó demasiado. Probá de nuevo; si es un documento largo, subilo por partes.";
  if (msg.includes("could not process") || msg.includes("invalid") && msg.includes("image")) return "No se pudo abrir la imagen. Probá con una captura de pantalla (PNG o JPG).";
  return "No se pudo leer el documento con IA. Probá de nuevo o subilo en Excel o CSV.";
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

/**
 * Parte el texto en trozos de un tamaño aproximado. Si las filas tienen fecha
 * (movimientos), corta solo antes de una fila nueva, así ninguna queda partida.
 * `header` repite las primeras líneas (encabezados) al comienzo de cada trozo.
 */
export function chunkText(text: string, maxChars: number, header = 0): string[] {
  const lines = text.split(/\r?\n/);
  const startsRow = (l: string) => /\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/.test(l);
  const dated = lines.filter(startsRow).length >= Math.max(2, lines.length * 0.15);
  const head = lines.slice(0, header);
  const out: string[] = [];
  let cur: string[] = [];
  let len = 0;
  for (const l of lines) {
    if (len > 0 && ((len > maxChars && (dated ? startsRow(l) : true)) || len > maxChars * 2.5)) {
      out.push(cur.join("\n"));
      cur = [...head];
      len = head.join("\n").length;
    }
    cur.push(l);
    len += l.length + 1;
  }
  if (cur.length > (out.length ? head.length : 0)) out.push(cur.join("\n"));
  return out;
}

const CHUNK = 6500;

const MAX_CHUNKS = 160;

export async function extractWithAi(input: AiInput, opts: ReadOpts = {}): Promise<AiResult> {
  if (!aiAvailable()) throw new ReadError("La lectura con IA no está configurada: subí el archivo en Excel o CSV.");
  const chunks = input.chunks ?? (input.text && input.text.length > CHUNK * 1.6 ? chunkText(input.text, CHUNK) : null);
  try {
    if (chunks && chunks.length > 1) {
      if (chunks.length > MAX_CHUNKS) throw new ReadError("El documento es demasiado largo para leerlo de una vez. Subilo por partes (por ejemplo, por año).");
      return await readInStages(input.fileName, chunks, opts);
    }
    return await readOne(chunks ? { fileName: input.fileName, text: chunks[0] } : input, true);
  } catch (e) {
    throw e instanceof ReadError || e instanceof PendingRead ? e : new ReadError(aiErrorMessage(e));
  }
}

/**
 * Documento largo: se lee por etapas. Cada parte leída se guarda enseguida; si el pedido se
 * queda sin tiempo, se avisa cuántas van (PendingRead) y el siguiente pedido sigue desde ahí.
 */
async function readInStages(fileName: string, chunks: string[], opts: ReadOpts): Promise<AiResult> {
  const total = chunks.length;
  const done = (await opts.store?.get(total)) ?? new Map<number, AiResult>();
  const missing = chunks.map((_, i) => i).filter((i) => !done.has(i));
  let stopped = false;
  const work = mapLimit(missing, 5, async (i) => {
    if (stopped || (opts.deadline && Date.now() > opts.deadline)) { stopped = true; return; }
    const r = await readOne({ fileName: `${fileName} (parte ${i + 1} de ${total})`, text: chunks[i] }, true, { timeout: 45_000, maxRetries: 1 });
    done.set(i, r);
    await opts.store?.set(i, total, r);
  });
  // Corte duro: si una parte se cuelga, se responde igual con lo que hay y se sigue en el próximo pedido.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hardStop = opts.deadline ? new Promise<"stop">((r) => { timer = setTimeout(() => r("stop"), Math.max(1000, opts.deadline! + 30_000 - Date.now())); }) : null;
  const outcome = await (hardStop ? Promise.race([work.then(() => "ok" as const), hardStop]) : work.then(() => "ok" as const));
  clearTimeout(timer);
  if (outcome === "stop") stopped = true;
  if (done.size < total) throw new PendingRead(done.size, total);
  return combineParts(chunks.map((_, i) => done.get(i)!));
}

/** Une las partes leídas de un mismo documento. */
export function combineParts(parts: AiResult[]): AiResult {
  const data: CanonicalImport = { platform: null, accountName: null, currency: "USD", asOf: null, holdings: [], transactions: [], cash: null, fx: null };
  const seen = new Set<string>();
  for (const p of parts) {
    for (const h of p.data.holdings) { if (!seen.has(h.symbol)) { seen.add(h.symbol); data.holdings.push(h); } }
    data.transactions.push(...p.data.transactions);
    data.platform ??= p.data.platform ?? null;
    data.accountName ??= p.data.accountName ?? null;
    if (p.data.asOf && (!data.asOf || p.data.asOf > data.asOf)) data.asOf = p.data.asOf;
  }
  data.currency = parts.find((p) => p.data.holdings.length || p.data.transactions.length)?.data.currency ?? parts[0]?.data.currency ?? "USD";
  const cashHoldings = data.holdings.filter((h) => h.assetType === "cash");
  data.cash = cashHoldings.length ? cashHoldings.reduce((s, h) => s + (h.marketValue ?? h.quantity), 0) : parts.map((p) => p.data.cash).find((c) => c != null) ?? null;
  const kinds = parts.map((p) => p.kind);
  const kind: DocumentKind = data.holdings.some((h) => h.assetType !== "cash") ? (kinds.includes("gains") && !kinds.includes("holdings") ? "gains" : "holdings")
    : data.transactions.length ? "transactions" : kinds.find((k) => k !== "unknown") ?? "unknown";
  return { kind, data, warnings: [...new Set(parts.flatMap((p) => p.warnings))] };
}

async function readOne(input: AiInput, canSplit: boolean, conn: { timeout: number; maxRetries: number } = { timeout: 100_000, maxRetries: 3 }): Promise<AiResult> {
  const client = new Anthropic(conn);
  const content: Anthropic.ContentBlockParam[] = [];
  if (input.pdfBase64) content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: input.pdfBase64 } });
  if (input.image) content.push({ type: "image", source: { type: "base64", media_type: input.image.mediaType, data: input.image.base64 } });
  content.push({ type: "text", text: `${INSTRUCTIONS}\n\nArchivo: ${input.fileName}${input.text ? `\n\nContenido:\n${input.text}` : ""}` });
  const schema = strictSchema(TOOL.input_schema);

  const structured = () => client.messages.create({
    model: MODEL, max_tokens: 16000, output_config: { format: { type: "json_schema", schema } }, messages: [{ role: "user", content }],
  });
  const plain = () => client.messages.create({
    model: MODEL, max_tokens: 16000,
    messages: [{ role: "user", content: [...content, { type: "text", text: `Respondé SOLO con un objeto JSON que cumpla este esquema, sin texto alrededor:\n${JSON.stringify(TOOL.input_schema)}` }] }],
  });

  let lastError: unknown = null;
  // Hasta dos intentos: si la respuesta llega cortada o con un JSON inválido, se vuelve a pedir.
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Anthropic.Message;
    try {
      res = await structured();
    } catch (e) {
      // Si el modelo no acepta el formato estructurado (error 400 por el esquema), se pide JSON plano.
      const err = e as { status?: number; message?: string };
      if (err.status !== 400 || /credit|billing|password|too large|exceed|maximum|could not process/i.test(err.message ?? "")) throw e;
      res = await plain();
    }
    if (res.stop_reason === "max_tokens") {
      // Respuesta cortada por larga: si es texto, se parte en dos y se lee cada mitad.
      if (input.text && canSplit && input.text.length > 800) {
        const halves = chunkText(input.text, Math.ceil(input.text.length / 2));
        if (halves.length > 1) return combineParts(await Promise.all(halves.map((text) => readOne({ fileName: input.fileName, text }, false))));
      }
      throw new ReadError("El documento es demasiado largo para leerlo de una vez. Subilo por partes (por ejemplo, por año) o en Excel.");
    }
    try {
      return sanitize(parseJsonText(res.content));
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof ReadError ? lastError : new ReadError("La lectura con IA devolvió una respuesta que no se pudo interpretar. Probá de nuevo.");
}

function parseJsonText(blocks: Anthropic.ContentBlock[]): Record<string, unknown> {
  const text = blocks.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("sin JSON");
  return JSON.parse(text.slice(start, end + 1));
}

const numOf = (v: unknown): number | null => (typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "string" ? parseNumber(v) : null);
const strOf = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const dateOf = (v: unknown): string | null => (typeof v === "string" ? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? (Number.isNaN(Date.parse(v)) ? null : v) : parseDate(v, "dmy")) : null);

/**
 * Limpia lo que devolvió la IA elemento por elemento: un dato suelto mal formado
 * (una fecha rara, un número como texto) se corrige o se descarta, sin tirar todo el documento.
 */
export function sanitize(raw: Record<string, unknown>): AiResult {
  let dropped = 0;
  const holdings: Holding[] = [];
  for (const x of (Array.isArray(raw.holdings) ? raw.holdings : []) as Record<string, unknown>[]) {
    const symbol = strOf(x?.symbol)?.toUpperCase();
    const quantity = numOf(x?.quantity);
    if (!symbol || quantity == null) { dropped++; continue; }
    holdings.push({
      symbol, name: strOf(x.name), quantity,
      assetType: (ASSET_TYPES as readonly string[]).includes(x.assetType as string) ? (x.assetType as AssetType) : "other",
      price: numOf(x.price), marketValue: numOf(x.marketValue), costBasis: numOf(x.costBasis), currency: strOf(x.currency),
    });
  }
  const transactions: Transaction[] = [];
  for (const x of (Array.isArray(raw.transactions) ? raw.transactions : []) as Record<string, unknown>[]) {
    const date = dateOf(x?.date);
    if (!date) { dropped++; continue; }
    const q = numOf(x.quantity);
    const type = (TX_TYPES as readonly string[]).includes(x.type as string) ? (x.type as TxType) : "other";
    const price = numOf(x.price), fees = numOf(x.fees);
    let amount = numOf(x.amount);
    // Si el importe vino sin la comisión (es exactamente cantidad × precio), se la suma:
    // el importe guardado es siempre lo que entró o salió del efectivo.
    if ((type === "buy" || type === "sell") && amount != null && q && price && fees && Math.abs(fees) > 0.004) {
      const gross = Math.abs(q) * price;
      if (Math.abs(Math.abs(amount) - gross) <= Math.max(0.02, 0.0002 * gross)) amount = type === "buy" ? -(gross + Math.abs(fees)) : gross - Math.abs(fees);
    }
    const desc = strOf(x.description)?.slice(0, 300) ?? null;
    transactions.push({
      date, type, symbol: strOf(x.symbol)?.toUpperCase() ?? null, quantity: q ? Math.abs(q) : null,
      price, fees: fees != null ? Math.abs(fees) : null, amount: amount != null ? Math.round(amount * 100) / 100 : null, currency: strOf(x.currency),
      description: desc && !(TX_TYPES as readonly string[]).includes(desc.toLowerCase()) ? desc : null,
    });
  }
  const kinds = ["holdings", "transactions", "gains", "statement", "unknown"];
  let kind = (kinds.includes(raw.kind as string) ? raw.kind : "unknown") as DocumentKind;
  // Si dijo "desconocido" pero trajo datos, vale lo que trajo.
  if (kind === "unknown" && holdings.length) kind = "holdings";
  if (kind === "unknown" && transactions.length) kind = "transactions";
  const warnings = (Array.isArray(raw.warnings) ? raw.warnings : []).filter((w): w is string => typeof w === "string" && w.trim() !== "").map((w) => w.slice(0, 400));
  return {
    kind,
    data: {
      platform: strOf(raw.platform), accountName: strOf(raw.accountName), currency: strOf(raw.currency)?.toUpperCase() ?? "USD",
      asOf: dateOf(raw.asOf), holdings, transactions, cash: numOf(raw.cash), fx: null,
    },
    warnings: [
      "Leído con IA: revisá los números antes de confirmar.",
      ...(dropped ? [`Se descartaron ${dropped} fila(s) que no se pudieron interpretar.`] : []),
      ...warnings,
    ],
  };
}

/** Los esquemas de salida estructurada piden additionalProperties: false en cada objeto. */
function strictSchema(node: unknown): Record<string, unknown> {
  if (Array.isArray(node)) return node.map(strictSchema) as unknown as Record<string, unknown>;
  if (!node || typeof node !== "object") return node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) out[k] = typeof v === "object" ? strictSchema(v) : v;
  if (out.type === "object") out.additionalProperties = false;
  return out;
}
