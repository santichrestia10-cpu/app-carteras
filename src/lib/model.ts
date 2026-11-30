/**
 * Formato canónico: todo documento de cualquier plataforma se convierte a esto.
 * Es lo único que conocen la base de datos, la reconciliación y las pantallas.
 */
import { z } from "zod";

export const ASSET_TYPES = [
  "stock", "etf", "preferred", "bond", "fund", "crypto", "cash", "option", "other",
] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const ASSET_TYPE_LABEL: Record<AssetType, string> = {
  stock: "Acciones",
  etf: "ETF",
  preferred: "Acciones preferidas",
  bond: "Bonos",
  fund: "Fondos",
  crypto: "Cripto",
  cash: "Liquidez",
  option: "Opciones",
  other: "Otros",
};

export const TX_TYPES = [
  "buy", "sell", "dividend", "interest", "tax", "fee",
  "deposit", "withdrawal", "split", "transfer_in", "transfer_out", "capital_return", "other",
] as const;
export type TxType = (typeof TX_TYPES)[number];

export const TX_TYPE_LABEL: Record<TxType, string> = {
  buy: "Compra",
  sell: "Venta",
  dividend: "Dividendo",
  interest: "Interés",
  tax: "Impuesto",
  fee: "Comisión",
  deposit: "Aporte",
  withdrawal: "Retiro",
  split: "Split",
  transfer_in: "Transferencia recibida",
  transfer_out: "Transferencia enviada",
  capital_return: "Devolución de capital",
  other: "Otro",
};

export const HoldingSchema = z.object({
  symbol: z.string().min(1),
  name: z.string().nullish(),
  assetType: z.enum(ASSET_TYPES).default("other"),
  quantity: z.number(),
  price: z.number().nullish(),
  marketValue: z.number().nullish(),
  costBasis: z.number().nullish(),
  currency: z.string().nullish(),
});
export type Holding = z.infer<typeof HoldingSchema>;

export const TransactionSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(TX_TYPES),
  symbol: z.string().nullish(),
  quantity: z.number().nullish(),
  price: z.number().nullish(),
  fees: z.number().nullish(),
  /** Efecto en el efectivo de la cuenta: negativo si sale plata, positivo si entra. */
  amount: z.number().nullish(),
  currency: z.string().nullish(),
  description: z.string().nullish(),
});
export type Transaction = z.infer<typeof TransactionSchema>;

export const CanonicalImportSchema = z.object({
  platform: z.string().nullish(),
  accountName: z.string().nullish(),
  currency: z.string().default("USD"),
  /** Fecha a la que corresponden las tenencias (yyyy-mm-dd). */
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  holdings: z.array(HoldingSchema).default([]),
  transactions: z.array(TransactionSchema).default([]),
  /** Efectivo disponible si el documento lo informa aparte de las tenencias. */
  cash: z.number().nullish(),
  /** Tipos de cambio que informa el documento: unidades de cada moneda por 1 USD (ej. { ARS: 1657.8 }). */
  fx: z.record(z.string(), z.number()).nullish(),
});
export type CanonicalImport = z.infer<typeof CanonicalImportSchema>;

/** Punto de historial sin detalle de tenencias (migraciones desde planillas). */
export const HistoryPointSchema = z.object({
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  total: z.number(),
  cash: z.number().nullish(),
});
export type HistoryPoint = z.infer<typeof HistoryPointSchema>;

/** Archivo de migración propio de la app (ej. desde la planilla de Google). */
export const AppExportSchema = z.object({
  format: z.literal("app-carteras/v1"),
  import: CanonicalImportSchema,
  history: z.array(HistoryPointSchema).default([]),
});

export type DocumentKind = "holdings" | "transactions" | "gains" | "statement" | "unknown";

export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  holdings: "Tenencias",
  transactions: "Movimientos",
  gains: "Resultados / costos",
  statement: "Resumen de cuenta",
  unknown: "No reconocido",
};

export interface ParsedDocument {
  fileName: string;
  kind: DocumentKind;
  method: "tabular" | "ai";
  data: CanonicalImport;
  /** Avisos para mostrar al usuario antes de confirmar. */
  warnings: string[];
  /** Si no se pudo leer: el motivo y qué hacer, para mostrarle al usuario. */
  failed?: string;
  /** Solo en archivos de migración: cortes históricos. */
  history?: HistoryPoint[];
  /** Reportes de período de una billetera (ej. Mercado Pago): saldo y rendimiento que informa el propio reporte. */
  period?: ReportPeriod;
}

export interface ReportPeriod {
  provider: "mercadopago";
  /** Primer y último día del período del reporte. */
  start: string;
  end: string;
  /** Dinero disponible al final del período, en la moneda del reporte. */
  balance: number;
  /** Rendimiento total del período según el reporte (puede no coincidir con la suma de las filas). */
  yieldTotal: number | null;
  /** El reporte trae el detalle de movimientos (los anuales no). */
  detailed: boolean;
}
