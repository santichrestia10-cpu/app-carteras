/**
 * Lee archivos tabulares (Excel o CSV) y los devuelve como hojas de celdas.
 */
import ExcelJS from "exceljs";
import Papa from "papaparse";
import type { Cell } from "./normalize";

export interface Sheet {
  name: string;
  rows: Cell[][];
}

export type FileFormat = "xlsx" | "csv" | "pdf" | "image" | "text" | "unsupported";

export function detectFormat(fileName: string, mime?: string | null): FileFormat {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (["xlsx", "xlsm"].includes(ext)) return "xlsx";
  if (["csv", "tsv"].includes(ext)) return "csv";
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext) || mime?.startsWith("image/")) return "image";
  if (["txt", "json"].includes(ext)) return "text";
  return "unsupported";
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
  const fmt = detectFormat(fileName);
  if (fmt === "xlsx") return readXlsx(buffer);
  if (fmt === "csv") return readCsv(new TextDecoder("utf-8").decode(buffer), fileName);
  throw new Error(`Formato no tabular: ${fileName}`);
}

/** Texto plano de las hojas, para mandarle a la IA cuando el lector fijo no alcanza. */
export function sheetsToText(sheets: Sheet[], maxRows = 400): string {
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
