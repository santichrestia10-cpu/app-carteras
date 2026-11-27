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
- Anotá en warnings todo lo que no estés seguro de haber leído bien.
Respondé solo llamando a la herramienta guardar_cartera.`;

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

  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 16000,
    tools: [TOOL],
    tool_choice: { type: "tool", name: TOOL.name },
    messages: [{ role: "user", content }],
  });
  const block = res.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") throw new Error("La IA no devolvió datos estructurados.");
  const raw = block.input as Record<string, unknown> & { kind?: DocumentKind; warnings?: string[] };
  const parsed = CanonicalImportSchema.safeParse(raw);
  if (!parsed.success) throw new Error("La IA devolvió datos con un formato inválido: " + parsed.error.issues[0]?.message);
  return {
    kind: raw.kind ?? "unknown",
    data: parsed.data,
    warnings: ["Leído con IA: revisá los números antes de confirmar.", ...(raw.warnings ?? [])],
  };
}
