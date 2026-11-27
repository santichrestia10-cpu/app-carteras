/**
 * Utilidades para leer celdas de cualquier export: números en formato
 * argentino ("1.234,56") o estadounidense ("1,234.56"), negativos entre
 * paréntesis, fechas como Date, serial de Excel o texto.
 */

export type Cell = string | number | boolean | Date | null | undefined;

export function cleanText(v: Cell): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\s+/g, " ").trim();
}

/** Texto sin acentos, en minúsculas, para comparar encabezados. */
export function norm(v: Cell): string {
  return cleanText(v)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%$/#]+/g, " ")
    .trim();
}

const EMPTY = new Set(["", "-", "--", "n/a", "na", "n/d", "nd", "null", "none"]);

/**
 * Convierte una celda en número. Devuelve null si no es un número.
 * Si el texto termina en %, devuelve la fracción (12,5% → 0.125).
 */
export function parseNumber(v: Cell, decimal?: "." | ","): number | null {
  if (v == null || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return null;
  let s = String(v).trim();
  if (EMPTY.has(s.toLowerCase())) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  const pct = s.endsWith("%");
  s = s.replace(/[%\s]|US\$|U\$S|USD|ARS|\$|€|£/gi, "");
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); }
  else if (s.endsWith("-")) { negative = !negative; s = s.slice(0, -1); }
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // El separador que aparece último es el decimal.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    // Solo comas: "1,234,567" son miles; "12,5" o "1234,56" es decimal.
    const parts = s.split(",");
    const looksThousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0] !== "0");
    const thousands = parts.length > 2 || (looksThousands && decimal !== ",");
    s = thousands ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (lastDot >= 0) {
    const parts = s.split(".");
    // "1.234.567" son miles; "1.234" es ambiguo: decide el formato del documento.
    const ambiguousThousands = parts.length === 2 && parts[1].length === 3 && parts[0] !== "0";
    if (parts.length > 2 || (ambiguousThousands && decimal === ",")) s = s.replace(/\./g, "");
    if (s.endsWith(".")) s = s.slice(0, -1);
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const out = negative ? -n : n;
  return pct ? out / 100 : out;
}

export type DateOrder = "dmy" | "mdy";

function iso(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** Convierte una celda en fecha ISO (yyyy-mm-dd). */
export function parseDate(v: Cell, order: DateOrder = "dmy"): string | null {
  if (v == null || typeof v === "boolean") return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  }
  if (typeof v === "number") {
    // Serial de Excel (días desde 1899-12-30), solo en un rango razonable.
    if (v > 20000 && v < 80000) {
      const ms = Math.round((v - 25569) * 86400 * 1000);
      const dt = new Date(ms);
      return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    return null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    const a = +m[1], b = +m[2];
    if (a > 12) return iso(y, b, a);
    if (b > 12) return iso(y, a, b);
    return order === "dmy" ? iso(y, b, a) : iso(y, a, b);
  }
  const months: Record<string, number> = {
    jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7,
    aug: 8, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dec: 12, dic: 12,
  };
  m = norm(s).match(/^(\d{1,2}) ([a-z]{3})[a-z]* (\d{4})$/);
  if (m && months[m[2]]) return iso(+m[3], months[m[2]], +m[1]);
  m = norm(s).match(/^([a-z]{3})[a-z]* (\d{1,2}) (\d{4})$/);
  if (m && months[m[1]]) return iso(+m[3], months[m[1]], +m[2]);
  return null;
}

/**
 * Decide si las fechas de texto del documento vienen como día/mes o mes/día:
 * si alguna tiene el primer número mayor a 12, es día/mes; si alguna tiene el
 * segundo mayor a 12, es mes/día. Si no se puede saber, usa la pista de idioma.
 */
export function detectDateOrder(cells: Cell[], englishHint: boolean): DateOrder {
  let dmy = 0, mdy = 0;
  for (const c of cells) {
    if (typeof c !== "string") continue;
    const m = c.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
    if (!m) continue;
    if (+m[1] > 12) dmy++;
    else if (+m[2] > 12) mdy++;
  }
  if (dmy > mdy) return "dmy";
  if (mdy > dmy) return "mdy";
  return englishHint ? "mdy" : "dmy";
}

/** Busca una fecha dentro de un texto libre ("Holdings as of : 11/03/2026"). */
export function findDateInText(text: string, order: DateOrder): string | null {
  const m = text.match(/(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/);
  return m ? parseDate(m[1], order) : null;
}

/**
 * Decide el separador decimal de un documento mirando los números escritos
 * como texto: "1.234,56" → coma; "1,234.56" → punto.
 */
export function detectDecimal(cells: Cell[], englishHint: boolean): "." | "," {
  let comma = 0, dot = 0;
  for (const c of cells) {
    if (typeof c !== "string") continue;
    const s = c.trim();
    if (/\d\.\d{3},\d/.test(s) || /^-?\$?\s?\d+,\d{1,2}$/.test(s)) comma++;
    else if (/\d,\d{3}\.\d/.test(s) || /^-?\$?\s?\d+\.\d{1,2}$/.test(s)) dot++;
  }
  if (comma > dot) return ",";
  if (dot > comma) return ".";
  return englishHint ? "." : ",";
}
