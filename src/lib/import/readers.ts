/**
 * Lee archivos tabulares (Excel o CSV) y los devuelve como hojas de celdas.
 */
import ExcelJS from "exceljs";
import Papa from "papaparse";
import type { Cell } from "./normalize";
import { unzipSync } from "fflate";

export interface Sheet {
  name: string;
  rows: Cell[][];
}

export type FileFormat = "xlsx" | "csv" | "html" | "pdf" | "image" | "text" | "json" | "xls-old" | "heic" | "office" | "unsupported";

const has = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/**
 * Qué es un archivo, mirando su contenido y no solo la extensión: muchos
 * brokers y bancos exportan ".xls" que en realidad son HTML o texto.
 */
export function detectFormat(fileName: string, mime?: string | null, buffer?: ArrayBuffer): FileFormat {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (buffer && buffer.byteLength >= 8) {
    const b = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4096));
    if (ascii(b, 0, 5) === "%PDF-") return "pdf";
    if (has(b, [0x50, 0x4b, 0x03, 0x04])) return ["docx", "pptx", "odt", "numbers", "pages"].includes(ext) ? "office" : "xlsx";
    if (has(b, [0xd0, 0xcf, 0x11, 0xe0])) return ext === "doc" ? "office" : "xls-old";
    if (has(b, [0xff, 0xd8, 0xff]) || has(b, [0x89, 0x50, 0x4e, 0x47]) || ascii(b, 0, 4) === "GIF8" || (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP")) return "image";
    if (ascii(b, 4, 8) === "ftyp" && /hei[cfs]|mif1|msf1|hev[cx]/.test(ascii(b, 8, 12))) return "heic";
    // Texto: se mira cómo empieza.
    const head = decodeText(buffer.slice(0, 4096)).trimStart().toLowerCase();
    if (/^(<!doctype html|<html|<head|<meta|<table|<\?xml[^>]*>\s*<(html|table)|<style|<div|<body)/.test(head) || (head.startsWith("<") && head.includes("<table"))) return "html";
    if (head.startsWith("{") || head.startsWith("[")) return ext === "csv" || ext === "tsv" ? "csv" : "json";
    if (["csv", "tsv", "xls", "xlsx"].includes(ext)) return "csv"; // texto separado por comas/tabs con otra extensión
    if (ext === "txt" || ext === "json" || mime?.startsWith("text/")) return "text";
    if (!/[\x00-\x08\x0e-\x1f]/.test(head.slice(0, 1000))) return guessDelimited(head) ? "csv" : "text";
    return "unsupported";
  }
  if (["xlsx", "xlsm"].includes(ext)) return "xlsx";
  if (ext === "xls") return "xls-old";
  if (["csv", "tsv"].includes(ext)) return "csv";
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (["heic", "heif"].includes(ext)) return "heic";
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext) || mime?.startsWith("image/")) return "image";
  if (ext === "json") return "json";
  if (ext === "txt") return "text";
  if (["htm", "html"].includes(ext)) return "html";
  return "unsupported";
}

function guessDelimited(head: string): boolean {
  const lines = head.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  return lines.length >= 2 && [";", "\t", ",", "|"].some((d) => lines.filter((l) => l.split(d).length >= 3).length >= Math.min(3, lines.length));
}

/** Decodifica texto respetando la codificación: UTF-8, UTF-16 o Windows-1252 (común en exports argentinos). */
export function decodeText(buffer: ArrayBuffer): string {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer).replace(/^﻿/, "");
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer).replace(/^﻿/, "");
  // UTF-16 sin marca: un byte nulo cada dos.
  if (b.length > 40 && b[1] === 0 && b[3] === 0 && b[5] === 0 && b[0] !== 0) return new TextDecoder("utf-16le").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", uuml: "ü", deg: "°", ordm: "º", ordf: "ª", euro: "€" };

function htmlText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-zA-Z]+);/g, (m, n) => ENTITIES[n] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

/** Tablas de un HTML (los ".xls" de muchos brokers y bancos son esto). Una hoja por tabla. */
export function readHtmlTables(html: string, name = "HTML"): Sheet[] {
  const clean = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const sheets: Sheet[] = [];
  // Tablas más internas primero: una tabla de maquetado que envuelve a otra no aporta filas propias.
  const tables = clean.match(/<table\b[^>]*>(?:(?!<table\b)[\s\S])*?<\/table>/gi) ?? [];
  tables.forEach((t, i) => {
    const rows: Cell[][] = [];
    for (const tr of t.match(/<tr\b[\s\S]*?(?=<tr\b|<\/table>)/gi) ?? []) {
      const cells: Cell[] = [];
      for (const m of tr.matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)(?=<t[dh]\b|<\/tr>|$)/gi)) {
        const span = Number(m[1].match(/colspan\s*=\s*["']?(\d+)/i)?.[1] ?? 1);
        cells.push(htmlText(m[2]) || null);
        for (let k = 1; k < Math.min(span, 50); k++) cells.push(null);
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length) sheets.push({ name: `${name} ${i + 1}`, rows });
  });
  return sheets;
}

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v == null) return null;
  if (v instanceof Date || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "object") {
    if ("result" in v) return cellValue((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ("richText" in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join("");
    if ("text" in v) return String((v as ExcelJS.CellHyperlinkValue).text);
    if ("error" in v) return null;
    // Fórmula sin resultado calculado (archivos generados por sistemas): no hay valor.
    if ("formula" in v || "sharedFormula" in v) return null;
  }
  return String(v);
}

export async function readXlsx(buffer: ArrayBuffer): Promise<Sheet[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const sheets: Sheet[] = [];
  wb.eachSheet((ws) => {
    const rows: Cell[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const values: Cell[] = [];
      for (let c = 1; c <= ws.columnCount; c++) values.push(cellValue(row.getCell(c).value));
      rows[rowNumber - 1] = values;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name: ws.name, rows });
  });
  return sheets;
}

/** Elige el separador que más se repite en las líneas (; , tab o |). */
function guessDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 50);
  let best = ",";
  let bestScore = -1;
  for (const d of [";", ",", "\t", "|"]) {
    const counts = lines.map((l) => l.split(d).length - 1).filter((n) => n > 0);
    if (!counts.length) continue;
    // Gana el que aparece en más líneas con la misma cantidad de columnas.
    const freq = new Map<number, number>();
    counts.forEach((n) => freq.set(n, (freq.get(n) ?? 0) + 1));
    const score = Math.max(...freq.values()) * 10 + counts.length;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

export function readCsv(text: string, name = "CSV"): Sheet[] {
  const clean = text.replace(/^﻿/, "");
  const res = Papa.parse<string[]>(clean, { skipEmptyLines: false, delimiter: guessDelimiter(clean) });
  return [{ name, rows: res.data as Cell[][] }];
}

export async function readTabular(fileName: string, buffer: ArrayBuffer): Promise<Sheet[]> {
  const fmt = detectFormat(fileName, null, buffer);
  // Un ZIP que no es un Excel (ej. el historial de Binance): se leen las planillas que trae adentro.
  if (fmt === "xlsx") {
    const zip = unzipSync(new Uint8Array(buffer));
    if (!zip["xl/workbook.xml"]) {
      const inner = Object.entries(zip).filter(([n]) => /\.(csv|xlsx|txt)$/i.test(n) && !n.startsWith("__MACOSX"));
      if (!inner.length) throw new Error("El ZIP no trae planillas.");
      const sheets: Sheet[] = [];
      for (const [n, bytes] of inner) {
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        sheets.push(...(/\.xlsx$/i.test(n) ? await readXlsx(ab) : readCsv(decodeText(ab), n)));
      }
      return sheets;
    }
    return readXlsx(buffer);
  }
  if (fmt === "csv") return readCsv(decodeText(buffer), fileName);
  if (fmt === "html") return readHtmlTables(decodeText(buffer), fileName);
  throw new Error(`Formato no tabular: ${fileName}`);
}

/** Texto plano de las hojas, para mandarle a la IA cuando el lector fijo no alcanza. */
export function sheetsToText(sheets: Sheet[], maxRows = 4000): string {
  return sheets
    .map((s) => {
      const lines = s.rows
        .slice(0, maxRows)
        .filter((r) => r.some((c) => c != null && c !== ""))
        .map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c ?? "")).join(" | "));
      return `### Hoja: ${s.name}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}
