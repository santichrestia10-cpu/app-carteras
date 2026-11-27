/**
 * Lector con IA para lo que el lector tabular no entiende: PDF, fotos de
 * resúmenes o planillas con formatos raros. Usa la API de Claude con una
 * herramienta cuyo esquema es el formato canónico, así la respuesta siempre
 * llega estructurada. Solo corre en el servidor.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ASSET_TYPES, CanonicalImportSchema, TX_TYPES, type CanonicalImport, type DocumentKind } from "../model";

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
- Si recibís una parte de un documento, extraé solo lo que está en esa parte y no lo menciones en warnings.
- Transferencias de dinero entre cuentas (traspaso de saldo, transferencia recibida/enviada de efectivo)
  son "deposit" o "withdrawal". "transfer_in"/"transfer_out" es solo para títulos (acciones, bonos).
- La fecha de cada movimiento es la de concertación (la primera), también en cauciones.
- Descripciones cortas (hasta 60 caracteres). Omití campos que no tengan dato.
Respondé con el objeto JSON pedido.`;

export interface AiInput {
  fileName: string;
  /** PDF o imagen en base64, o texto ya extraído de una planilla. */
  pdfBase64?: string;
  image?: { base64: string; mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif" };
  text?: string;
}

export function aiAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export async function extractWithAi(input: AiInput): Promise<{ kind: DocumentKind; data: CanonicalImport; warnings: string[] }> {
  if (!aiAvailable()) throw new Error("Falta configurar ANTHROPIC_API_KEY para leer este tipo de documento.");
  const client = new Anthropic();
  const content: Anthropic.ContentBlockParam[] = [];
  if (input.pdfBase64) content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: input.pdfBase64 } });
  if (input.image) content.push({ type: "image", source: { type: "base64", media_type: input.image.mediaType, data: input.image.base64 } });
  content.push({ type: "text", text: `${INSTRUCTIONS}\n\nArchivo: ${input.fileName}${input.text ? `\n\nContenido:\n${input.text}` : ""}` });

  // Salida estructurada con el esquema canónico (no todos los modelos aceptan
  // forzar una herramienta). Si el modelo no soporta el formato, se pide JSON plano.
  const schema = strictSchema(TOOL.input_schema);
  let raw: Record<string, unknown> & { kind?: DocumentKind; warnings?: string[] };
  try {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 16000,
      output_config: { format: { type: "json_schema", schema } },
      messages: [{ role: "user", content }],
    });
    if (res.stop_reason === "max_tokens") throw new Error("El documento es demasiado largo para leerlo de una vez: subilo por partes (por ejemplo, por año).");
    raw = parseJsonText(res.content);
  } catch (e) {
    // Si el esquema o el formato no se aceptan (error 400), se reintenta pidiendo JSON plano.
    const status = (e as { status?: number }).status;
    if (status !== 400) throw e;
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 16000,
      messages: [{ role: "user", content: [...content, { type: "text", text: `Respondé SOLO con un objeto JSON que cumpla este esquema, sin texto alrededor:\n${JSON.stringify(TOOL.input_schema)}` }] }],
    });
    raw = parseJsonText(res.content);
  }
  const parsed = CanonicalImportSchema.safeParse(raw);
  if (!parsed.success) throw new Error("La IA devolvió datos con un formato inválido: " + parsed.error.issues[0]?.message);
  return {
    kind: raw.kind ?? "unknown",
    data: parsed.data,
    warnings: ["Leído con IA: revisá los números antes de confirmar.", ...(raw.warnings ?? [])],
  };
}

function parseJsonText(blocks: Anthropic.ContentBlock[]): Record<string, unknown> & { kind?: DocumentKind; warnings?: string[] } {
  const text = blocks.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("La IA no devolvió datos estructurados.");
  return JSON.parse(text.slice(start, end + 1));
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
