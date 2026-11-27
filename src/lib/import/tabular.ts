/**
 * Lector genérico de exports tabulares de cualquier broker o banco.
 *
 * No conoce formatos específicos: busca la fila de encabezados, reconoce las
 * columnas por sus nombres (en español o inglés), decide si la hoja tiene
 * tenencias, movimientos o lotes con costos, y la convierte al formato canónico.
 * Si no logra entender la hoja con confianza, devuelve null y se usa la IA.
 */
import type { AssetType, CanonicalImport, DocumentKind, Holding, Transaction, TxType } from "../model";
import {
  type Cell, type DateOrder, cleanText, detectDateOrder, detectDecimal,
  findDateInText, norm, parseDate, parseNumber,
} from "./normalize";
import type { Sheet } from "./readers";

type Field =
  | "symbol" | "name" | "quantity" | "price" | "marketValue" | "costBasis" | "unitCost"
  | "assetClass" | "assetSubClass" | "currency" | "date" | "txType" | "description"
  | "amount" | "fees" | "lotDate" | "available" | "pledged" | "status";

/** Nombres de columna conocidos. El primero de cada lista es el más fuerte. */
const SYNONYMS: Record<Field, string[]> = {
  symbol: ["symbol", "ticker", "security id", "simbolo", "especie", "codigo", "instrumento", "security", "activo", "papel"],
  name: ["security description", "symbol description", "description", "descripcion", "nombre", "name", "denominacion"],
  quantity: ["quantity", "qty", "shares", "cantidad", "nominales", "tenencia", "units", "cuotapartes", "cantidad nominal"],
  price: ["last price", "price", "precio", "ultimo precio", "precio actual", "cotizacion", "market price", "last"],
  marketValue: ["market value", "valor de mercado", "valuacion", "valorizacion", "monto valuado", "valor actual", "total valuado", "value", "valor"],
  costBasis: ["total cost", "cost basis", "costo total", "costo", "book value", "invested", "monto invertido"],
  unitCost: ["unit cost", "average cost", "avg cost", "precio promedio", "ppc", "costo promedio", "precio de compra", "costo unitario"],
  assetClass: ["asset classification", "asset class", "tipo de activo", "clase de activo", "asset type", "security type", "tipo instrumento", "clase"],
  assetSubClass: ["sub asset classification", "sub asset class", "subtipo"],
  currency: ["currency", "moneda", "divisa"],
  date: ["date", "fecha", "trade date", "fecha operacion", "fecha de operacion", "fecha concertacion", "process date", "fecha liquidacion", "settlement date"],
  txType: ["transaction type", "action", "tipo de operacion", "operacion", "tipo movimiento", "movimiento", "type", "tipo"],
  description: ["activity description", "descripcion", "description", "detalle", "concepto", "details", "referencia"],
  amount: ["net amount", "importe neto", "monto neto", "amount", "importe", "monto", "neto", "total"],
  fees: ["commission / fees", "commission", "fees", "comision", "comisiones", "gastos", "aranceles"],
  lotDate: ["opening trade date", "acquisition date", "fecha de compra", "open date", "lot #", "lote"],
  // Algunos brokers separan la cantidad en disponible + en garantía (la "cantidad" es una fórmula).
  available: ["disponibles", "disponible", "available", "libre"],
  pledged: ["garantia", "en garantia", "bloqueado", "pledged", "collateral"],
  status: ["estado", "status"],
};

const ENGLISH_WORDS = ["quantity", "price", "symbol", "market value", "description", "date", "amount", "cost", "security"];

interface Mapping {
  headerRow: number;
  cols: Partial<Record<Field, number>>;
  english: boolean;
}

function scoreHeader(cell: string, syn: string): number {
  if (!cell) return 0;
  if (cell === syn) return 10;
  if (cell.replace(/ \(?\$\)?$/, "") === syn) return 9;
  if (cell.startsWith(syn + " ") || cell.endsWith(" " + syn)) return 5;
  if (syn.length >= 5 && cell.includes(syn)) return 3;
  return 0;
}

function mapHeader(row: Cell[]): Partial<Record<Field, number>> {
  const cells = row.map(norm);
  const candidates: { field: Field; col: number; score: number }[] = [];
  (Object.keys(SYNONYMS) as Field[]).forEach((field) => {
    SYNONYMS[field].forEach((syn, rank) => {
      cells.forEach((cell, col) => {
        const s = scoreHeader(cell, syn);
        if (s > 0) candidates.push({ field, col, score: s * 10 - rank });
      });
    });
  });
  candidates.sort((a, b) => b.score - a.score);
  const cols: Partial<Record<Field, number>> = {};
  const usedCols = new Set<number>();
  for (const c of candidates) {
    if (cols[c.field] != null || usedCols.has(c.col)) continue;
    cols[c.field] = c.col;
    usedCols.add(c.col);
  }
  return cols;
}

function findHeader(rows: Cell[][]): Mapping | null {
  let best: Mapping | null = null;
  let bestScore = 0;
  const limit = Math.min(rows.length, 60);
  for (let i = 0; i < limit; i++) {
    const row = rows[i] ?? [];
    const filled = row.filter((c) => cleanText(c) !== "").length;
    if (filled < 3) continue;
    // Una fila de encabezados casi no tiene números.
    const numeric = row.filter((c) => typeof c === "number").length;
    if (numeric > filled / 2) continue;
    const cols = mapHeader(row);
    const n = Object.keys(cols).length;
    const core = (cols.symbol != null ? 1 : 0) + (cols.quantity != null ? 1 : 0) + (cols.date != null ? 1 : 0) + (cols.amount != null ? 1 : 0);
    const score = n + core * 2;
    if (core >= 2 && score > bestScore) {
      bestScore = score;
      const text = row.map(norm).join(" ");
      best = { headerRow: i, cols, english: ENGLISH_WORDS.filter((w) => text.includes(w)).length >= 2 };
    }
  }
  return best;
}

// ---------- clasificación de activos y movimientos ----------

export function inferAssetType(...texts: (string | null | undefined)[]): AssetType {
  const t = norm(texts.filter(Boolean).join(" "));
  const has = (...w: string[]) => w.some((x) => new RegExp(`(^| )${x}`).test(t));
  // Códigos típicos de fondos money market o saldos en moneda.
  if (/(^| )(mmf[a-z]*|usd\d{3,}|ars\d{3,})( |$)/.test(t)) return "cash";
  if (has("money market", "money fund", "cash", "efectivo", "liquidez", "dollars currency", "currency", "caucion", "saldo disponible")) return "cash";
  if (has("bitcoin", "ethereum", "crypto", "cripto", "btc", "eth", "solana")) return "crypto";
  if (has("preferred", "preferida", "pfd")) return "preferred";
  if (has("exchange traded", "etf")) return "etf";
  if (has("bond", "bono", "treasury", "obligacion negociable", "obligaciones negociables", "letra", "fixed income", "renta fija", "on ")) return "bond";
  if (has("option", "opcion", "call ", "put ")) return "option";
  if (has("fund", "fondo", "fci", "mutual")) return "fund";
  if (has("equit", "common", "accion", "stock", "cedear", "share", "adr", "ordinary")) return "stock";
  // Descripciones típicas de acciones: "NVIDIA CORP COM", "ALPHABET INC CL A", "IREN LTD REGISTERED SHS".
  if (/( |^)(com|corp|corporation|inc|ltd|plc|cl [a-c]|class [a-c]|shs|co|sa|ag|nv|holdings?)( |$)/.test(t)) return "stock";
  return "other";
}

const TX_RULES: [TxType, string[]][] = [
  ["split", ["split", "desdoblamiento"]],
  ["tax", ["non resident alien tax", "withholding", "nra tax", "tax", "impuesto", "retencion", "percepcion"]],
  ["capital_return", ["return of principal", "return of capital", "devolucion de capital", "amortizacion", "reembolso de capital"]],
  ["dividend", ["dividend", "dividendo", "div received"]],
  ["interest", ["interest", "interes", "renta", "coupon", "cupon"]],
  ["buy", ["buy", "bought", "compra", "purchase", "suscripcion"]],
  ["sell", ["sell", "sold", "venta", "rescate", "redemption"]],
  ["deposit", ["federal funds received", "funds received", "wire received", "incoming wire", "deposit", "deposito", "ingreso de fondos", "aporte", "transferencia recibida", "ach credit"]],
  ["withdrawal", ["wire out", "outgoing wire", "funds paid", "withdraw", "retiro", "egreso de fondos", "extraccion", "transferencia enviada", "ach debit"]],
  ["transfer_in", ["receive securities", "securities received", "transfer in", "ingreso de titulos"]],
  ["transfer_out", ["deliver securities", "securities delivered", "transfer out", "egreso de titulos"]],
  ["fee", ["fee", "comision", "commission", "arancel", "gasto", "derecho de mercado"]],
];

/** Movimientos internos que se compensan entre sí (no son ingresos ni gastos). */
const NEUTRAL = ["activity within your acct", "activity within your account", "journal", "movimiento interno",
  "caucion", "colocacion", "repurchase agreement", "pase "];

/** Órdenes que no se ejecutaron: no movieron plata. */
const NOT_EXECUTED = ["cancelad", "rechazad", "anulad", "vencid", "pendiente", "cancelled", "canceled", "rejected", "expired"];

const isNeutral = (...texts: (string | null | undefined)[]) => {
  const t = norm(texts.filter(Boolean).join(" "));
  return NEUTRAL.some((w) => t.includes(w));
};

export function inferTxType(...texts: (string | null | undefined)[]): TxType {
  const t = norm(texts.filter(Boolean).join(" "));
  for (const [type, words] of TX_RULES) if (words.some((w) => t.includes(w))) return type;
  return "other";
}

// ---------- lectura de las filas ----------

interface Ctx {
  order: DateOrder;
  decimal: "." | ",";
}

function get(row: Cell[], col: number | undefined): Cell {
  return col == null ? null : row[col];
}

function num(row: Cell[], col: number | undefined, ctx: Ctx): number | null {
  return parseNumber(get(row, col), ctx.decimal);
}

function symbolOf(v: Cell): string | null {
  const s = cleanText(v).toUpperCase();
  if (!s || ["N/A", "NA", "-", "--", "TOTAL", "TOTALES", "SUBTOTAL"].includes(s)) return null;
  return s;
}

function isTotalRow(row: Cell[]): boolean {
  return row.some((c) => /^(sub)?totales?\b|^total\b/i.test(cleanText(c)));
}

function readHoldings(rows: Cell[][], m: Mapping, ctx: Ctx): { holdings: Holding[]; lotsMerged: number; dupes: number } {
  const c = { ...m.cols, name: m.cols.name ?? m.cols.description };
  // Filas exactamente repetidas (pasa en algunos exports) se descartan.
  const seen = new Set<string>();
  let dupes = 0;
  const raw: { symbol: string; row: Cell[]; qty: number; isLot: boolean; section: string }[] = [];
  // Hojas divididas en secciones ("Tipo de Activo: Bonos", "Acciones"…): la sección dice la clase.
  const sectionOf = (row: Cell[]) => {
    const filled = row.map(cleanText).filter(Boolean);
    return filled.length === 1 ? filled[0].match(/^(?:tipo de activo|asset (?:type|class)|clase de activo)\s*:\s*(.+)$/i)?.[1] ?? null : null;
  };
  // La primera sección puede estar justo arriba del encabezado.
  let section = sectionOf(rows[m.headerRow - 1] ?? []) ?? "";
  for (let i = m.headerRow + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const sec = sectionOf(row);
    if (sec) { section = sec; continue; }
    if (isTotalRow(row)) continue;
    const symbol = symbolOf(get(row, c.symbol)) ?? (c.symbol == null ? symbolOf(get(row, c.name)) : null);
    if (symbol && norm(symbol) === norm(cleanText(get(row, c.symbol)) || "") && SYNONYMS.symbol.includes(norm(symbol))) continue; // encabezado repetido
    let qty = num(row, c.quantity, ctx);
    if (qty == null && (c.available != null || c.pledged != null)) {
      const a = num(row, c.available, ctx), p = num(row, c.pledged, ctx);
      if (a != null || p != null) qty = (a ?? 0) + (p ?? 0);
    }
    if (!symbol || qty == null) continue;
    const key = JSON.stringify(row);
    if (seen.has(key)) { dupes++; continue; }
    seen.add(key);
    const lot = c.lotDate != null ? parseDate(get(row, c.lotDate), ctx.order) : null;
    raw.push({ symbol, row, qty, isLot: lot != null, section });
  }

  // Exports por lote: una fila resumen por símbolo + una por lote. Si hay una
  // fila cuya cantidad es la suma de las demás, es el resumen y se usa esa.
  const bySymbol = new Map<string, typeof raw>();
  raw.forEach((r) => bySymbol.set(r.symbol, [...(bySymbol.get(r.symbol) ?? []), r]));
  const holdings: Holding[] = [];
  let lotsMerged = 0;
  for (const [symbol, list] of bySymbol) {
    let rowsToUse = list;
    if (list.length > 1) {
      const total = list.find((r) => {
        const others = list.filter((o) => o !== r).reduce((s, o) => s + o.qty, 0);
        return Math.abs(others - r.qty) < 1e-6 * Math.max(1, Math.abs(r.qty));
      });
      if (total) rowsToUse = [total];
      lotsMerged += list.length - 1;
    }
    let quantity = 0, marketValue = 0, costBasis = 0;
    let hasMv = false, hasCost = false;
    let price: number | null = null;
    let name: string | null = null, cls = "", sub = "", currency: string | null = null;
    for (const r of rowsToUse) {
      quantity += r.qty;
      const mv = num(r.row, c.marketValue, ctx);
      if (mv != null) { marketValue += mv; hasMv = true; }
      let cost = num(r.row, c.costBasis, ctx);
      if (cost == null) {
        const uc = num(r.row, c.unitCost, ctx);
        if (uc != null) cost = uc * r.qty;
      }
      if (cost != null) { costBasis += cost; hasCost = true; }
      price = num(r.row, c.price, ctx) ?? price;
      name = name ?? (cleanText(get(r.row, c.name)) || null);
      cls = cls || cleanText(get(r.row, c.assetClass));
      sub = sub || cleanText(get(r.row, c.assetSubClass)) || r.section;
      currency = currency ?? (cleanText(get(r.row, c.currency)) || null);
    }
    const assetType = /^(moneda|monedas|disponibilidad|disponibilidades|efectivo|cash|currency)$/i.test(norm(sub)) ? "cash" : inferAssetType(sub, cls, name, symbol);
    if (assetType === "cash") {
      const value = hasMv ? marketValue : quantity * (price ?? 1);
      holdings.push({ symbol, name, assetType, quantity: value, price: 1, marketValue: value, costBasis: value, currency });
      continue;
    }
    holdings.push({
      symbol, name, assetType, quantity,
      price: price ?? (hasMv && quantity ? marketValue / quantity : null),
      marketValue: hasMv ? marketValue : price != null ? price * quantity : null,
      costBasis: hasCost ? costBasis : null,
      currency,
    });
  }
  return { holdings, lotsMerged, dupes };
}

function readTransactions(rows: Cell[][], m: Mapping, ctx: Ctx): Transaction[] {
  const c = m.cols;
  const out: Transaction[] = [];
  for (let i = m.headerRow + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (isTotalRow(row)) continue;
    const date = parseDate(get(row, c.date), ctx.order);
    if (!date) continue;
    if (NOT_EXECUTED.some((w) => norm(cleanText(get(row, c.status))).includes(w))) continue;
    const typeText = cleanText(get(row, c.txType));
    const desc = cleanText(get(row, c.description));
    // Cauciones y pases: el capital sale y vuelve. En una lista de órdenes el monto
    // no es un movimiento de efectivo, así que se registra sin importe ni posición.
    if (isNeutral(typeText, desc, cleanText(get(row, c.symbol)))) {
      out.push({ date, type: "other", symbol: null, quantity: null, price: null, fees: null, amount: null, currency: cleanText(get(row, c.currency)) || null, description: [typeText, desc].filter(Boolean).join(" · ") || "Movimiento interno" });
      continue;
    }
    // Primero el tipo declarado; si no dice nada útil (ej. "Cash"), la descripción.
    let type = inferTxType(typeText);
    if (type === "other") type = inferTxType(desc, cleanText(get(row, c.name)));
    let quantity = num(row, c.quantity, ctx);
    const price = num(row, c.price, ctx);
    const fees = num(row, c.fees, ctx);
    let amount = num(row, c.amount, ctx);
    if (quantity != null) quantity = Math.abs(quantity);
    if (quantity === 0) quantity = null;
    if (amount == null && quantity != null && price != null) {
      const gross = quantity * price;
      if (type === "buy") amount = -(gross + (fees ?? 0));
      if (type === "sell") amount = gross - (fees ?? 0);
    }
    if (amount != null && amount > 0 && ["buy", "withdrawal", "tax", "fee", "transfer_out"].includes(type)) amount = -amount;
    if (amount != null && amount < 0 && ["sell", "dividend", "interest", "deposit", "capital_return"].includes(type)) amount = -amount;
    out.push({
      date, type,
      symbol: symbolOf(get(row, c.symbol)),
      quantity,
      price: price && price !== 0 ? price : null,
      fees: fees || null,
      amount,
      currency: cleanText(get(row, c.currency)) || null,
      description: desc || typeText || null,
    });
  }
  return out;
}

function preambleInfo(rows: Cell[][], headerRow: number, order: DateOrder) {
  let asOf: string | null = null;
  let currency: string | null = null;
  let account: string | null = null;
  const fx: Record<string, number> = {};
  for (let i = 0; i < headerRow; i++) {
    const cells = rows[i] ?? [];
    const text = cells.map(cleanText).filter(Boolean).join(" ");
    const t = norm(text);
    if (!asOf && /(as of|al dia|fecha|holdings as of|tenencia al|al \d)/.test(t)) asOf = findDateInText(text, order);
    // Tipo de cambio informado en el encabezado: "TC USD MEP: 1657,83".
    if (/(^| )(tc|tipo de cambio|dolar|cotizacion)( usd)? mep/.test(t) && !fx.ARS) {
      const v = cells.map((c) => (typeof c === "number" ? c : parseNumber(c))).find((x) => x != null && x > 1);
      if (v) fx.ARS = v;
    }
    const cur = text.match(/\b(USD|ARS|EUR|U\$S|BRL|MXN|CLP|UYU)\b/i);
    if (!currency && cur && /(currency|moneda|values are in|valores en)/.test(t)) currency = cur[1].toUpperCase().replace("U$S", "USD");
    const acc = text.match(/(account(?: number)?|cuenta(?: comitente)?|comitente)\s*[:#]?\s*([A-Z0-9-]{4,})/i);
    if (!account && acc) account = acc[2];
  }
  return { asOf, currency, account, fx: Object.keys(fx).length ? fx : null };
}

export interface TabularResult {
  kind: DocumentKind;
  data: CanonicalImport;
  warnings: string[];
}

/** Intenta leer una hoja; devuelve null si no se reconoce la estructura. */
export function parseSheet(sheet: Sheet, fileName: string): TabularResult | null {
  const m = findHeader(sheet.rows);
  if (!m) return null;
  const allCells = sheet.rows.flat();
  const ctx: Ctx = {
    order: detectDateOrder(allCells, m.english),
    decimal: detectDecimal(allCells, m.english),
  };
  const pre = preambleInfo(sheet.rows, m.headerRow, ctx.order);
  // Sin moneda declarada: se deduce del signo de los montos. "$" solo, con decimales
  // con coma, es el formato de los brokers y bancos argentinos: pesos.
  const signs = c0(m).currency == null && !pre.currency ? currencySigns(allCells) : null;
  const guessed = signs && signs.usd > 0 && signs.peso === 0 ? "USD" : signs && signs.peso >= 2 && signs.usd === 0 && ctx.decimal === "," ? "ARS" : null;
  const docCurrency = pre.currency ?? guessed ?? "USD";
  const fromName = findDateInText(fileName.replace(/_/g, "/"), ctx.order) ?? findDateInText(fileName, ctx.order);
  const c = m.cols;
  const warnings: string[] = [];
  if (guessed === "ARS") warnings.push("Los montos figuran con el signo $ y formato argentino: se tomaron como pesos (ARS). Si están en dólares, avisanos.");

  // Movimientos: fecha por fila + importe o tipo, y sin valuación de mercado.
  const isTx = c.date != null && (c.amount != null || c.txType != null) && c.marketValue == null && c.lotDate == null;
  if (isTx) {
    const transactions = readTransactions(sheet.rows, m, ctx);
    if (!transactions.length) return null;
    const unknown = transactions.filter((t) => t.type === "other" && !isNeutral(t.description) && t.description !== "Movimiento interno").length;
    if (unknown) warnings.push(`${unknown} movimiento(s) sin tipo reconocido: revisalos antes de confirmar.`);
    const dates = transactions.map((t) => t.date).sort();
    return {
      kind: "transactions",
      data: {
        platform: null, accountName: pre.account, currency: docCurrency,
        asOf: dates[dates.length - 1] ?? null, holdings: [], transactions, cash: null,
      },
      warnings,
    };
  }

  if (c.symbol == null && c.name == null) return null;
  if (c.quantity == null) return null;
  const { holdings, lotsMerged, dupes } = readHoldings(sheet.rows, m, ctx);
  if (!holdings.length) return null;
  const isGains = c.lotDate != null || lotsMerged > 0 || (c.unitCost != null && c.marketValue == null && c.price == null);
  if (dupes) warnings.push(`Se ignoraron ${dupes} fila(s) repetidas del archivo.`);
  const asOf = pre.asOf ?? fromName;
  if (!asOf) warnings.push("No se encontró la fecha del documento: indicala antes de confirmar.");
  const cash = holdings.filter((h) => h.assetType === "cash").reduce((s, h) => s + (h.marketValue ?? 0), 0);
  return {
    kind: isGains ? "gains" : "holdings",
    data: {
      platform: null, accountName: pre.account, currency: docCurrency,
      asOf, holdings, transactions: [], cash: cash || null, fx: pre.fx,
    },
    warnings,
  };
}

/**
 * Lee todas las hojas (o tablas) del archivo y las combina: un mismo Excel puede
 * traer las tenencias en una hoja, los movimientos en otra y los costos en otra.
 */
export function parseSheets(sheets: Sheet[], fileName: string): TabularResult | null {
  const results = sheets.map((s) => parseSheet(s, fileName)).filter((r): r is TabularResult => r != null);
  if (!results.length) return null;
  if (results.length === 1) return results[0];
  const withPositions = (r: TabularResult) => r.data.holdings.filter((h) => h.assetType !== "cash").length;
  const holdingDocs = results.filter((r) => r.kind === "holdings");
  const gainDocs = results.filter((r) => r.kind === "gains");
  const txDocs = results.filter((r) => r.kind === "transactions");
  const primaryList = holdingDocs.length ? holdingDocs : gainDocs;
  const map = new Map<string, Holding>();
  // Varias hojas de tenencias (ej. una por tipo de activo) se suman; la misma posición repetida no.
  for (const r of primaryList) for (const h of r.data.holdings) if (!map.has(h.symbol)) map.set(h.symbol, { ...h });
  if (holdingDocs.length) {
    for (const g of gainDocs) for (const h of g.data.holdings) {
      const cur = map.get(h.symbol);
      if (cur && cur.costBasis == null && h.costBasis != null && Math.abs(h.quantity - cur.quantity) < 1e-6) cur.costBasis = h.costBasis;
    }
  }
  const holdings = [...map.values()];
  const transactions = txDocs.flatMap((r) => r.data.transactions).sort((a, b) => a.date.localeCompare(b.date));
  const main = [...primaryList].sort((a, b) => withPositions(b) - withPositions(a))[0] ?? txDocs[0];
  const cash = holdings.filter((h) => h.assetType === "cash").reduce((sum, h) => sum + (h.marketValue ?? 0), 0);
  return {
    kind: holdings.length ? (holdingDocs.length ? "holdings" : "gains") : "transactions",
    data: {
      ...main.data,
      asOf: primaryList.map((r) => r.data.asOf).find(Boolean) ?? main.data.asOf,
      accountName: results.map((r) => r.data.accountName).find(Boolean) ?? null,
      fx: results.map((r) => r.data.fx).find(Boolean) ?? null,
      holdings, transactions, cash: holdings.length ? cash || null : null,
    },
    warnings: [...new Set(results.flatMap((r) => r.warnings))],
  };
}

const c0 = (m: { cols: Partial<Record<Field, number>> }) => m.cols;

/** Cuenta montos escritos con signo de dólar explícito (US$, U$S, USD) y con "$" solo. */
function currencySigns(cells: Cell[]): { usd: number; peso: number } {
  let usd = 0, peso = 0;
  for (const cell of cells) {
    if (typeof cell !== "string") continue;
    const t = cell.trim();
    if (/^[-(]?\s*(US\$|U\$S|U\$D|USD)\s*[-(]?\d/i.test(t) || /\d\s*(USD|US\$|U\$S)$/i.test(t)) usd++;
    else if (/^[-(]?\s*(AR\$|ARS|\$)\s*[-(]?\d/i.test(t)) peso++;
  }
  return { usd, peso };
}

/** Qué tan confiable es una lectura (0 a 1): si la fija sale baja, se pide una segunda lectura a la IA. */
export function quality(data: CanonicalImport): number {
  const hs = data.holdings.filter((h) => h.assetType !== "cash");
  const txs = data.transactions;
  let score = 1;
  if (hs.length) {
    const valued = hs.filter((h) => h.price != null || h.marketValue != null).length / hs.length;
    const odd = hs.filter((h) => h.symbol.length > 25 || /^\d+([.,]\d+)?$/.test(h.symbol)).length / hs.length;
    score = Math.min(score, valued, 1 - odd);
  }
  if (txs.length) {
    const unknown = txs.filter((t) => t.type === "other" && t.description !== "Movimiento interno" && !isNeutral(t.description)).length / txs.length;
    const empty = txs.filter((t) => t.amount == null && t.quantity == null && t.type !== "other").length / txs.length;
    score = Math.min(score, 1 - unknown, 1 - empty);
  }
  return hs.length || data.holdings.length || txs.length ? score : 0;
}

/** Reconoce la plataforma por pistas en el texto del archivo (solo informativo). */
export function guessPlatform(sheets: Sheet[]): string | null {
  const text = norm(sheets.flatMap((s) => s.rows.slice(0, 80).flat()).map(cleanText).join(" "));
  const known: [string, string[]][] = [
    ["Pershing", ["pershing"]],
    ["Interactive Brokers", ["interactive brokers", "ibkr"]],
    ["Charles Schwab", ["schwab"]],
    ["Fidelity", ["fidelity"]],
    ["InvertirOnline", ["invertironline", "iol"]],
    ["Balanz", ["balanz"]],
    ["Bull Market", ["bull market"]],
    ["Cocos Capital", ["cocos"]],
    ["PPI", ["portfolio personal", "ppi"]],
    ["Inviu", ["inviu"]],
  ];
  for (const [name, words] of known) if (words.some((w) => new RegExp(`(^| )${w}( |$)`).test(text))) return name;
  return null;
}
