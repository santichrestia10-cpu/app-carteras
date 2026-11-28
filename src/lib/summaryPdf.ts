/**
 * El resumen ejecutivo en un PDF de una página, armado en el navegador (no se
 * manda nada a ningún servidor). Se carga solo cuando se toca "Descargar".
 */
import { jsPDF } from "jspdf";
import { keyFigures } from "@/components/ExecutiveSummary";
import { APP_NAME, SLOGAN } from "./brand";
import { date, money, pct } from "./format";
import type { SummaryFacts, SummaryText } from "./summary";

/** Las fuentes del PDF no traen algunos signos (menos tipográfico, comillas curvas): se pasan a su versión simple. */
export const plain = (s: string) => s
  .replace(/[−–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/…/g, "...").replace(/[   ]/g, " ").replace(/[^\x20-\x7e¡-ÿ]/g, "");

export async function summaryPdf(f: SummaryFacts, t: SummaryText | null): Promise<jsPDF> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 18, width = W - M * 2;
  let y = 20;
  const ink: [number, number, number] = [14, 23, 38], muted: [number, number, number] = [91, 100, 114], accent: [number, number, number] = [30, 64, 175];
  const text = (s: string, x: number, size: number, color = ink, style: "normal" | "bold" = "normal", opts?: { align?: "right"; maxWidth?: number }) => {
    doc.setFont("helvetica", style); doc.setFontSize(size); doc.setTextColor(...color);
    doc.text(plain(s), x, y, opts);
  };
  const para = (s: string, size: number, color = ink, indent = 0, lead = 1.45) => {
    doc.setFont("helvetica", "normal"); doc.setFontSize(size); doc.setTextColor(...color);
    const lines = doc.splitTextToSize(plain(s), width - indent) as string[];
    const step = size * 0.3528 * lead;
    for (const l of lines) { if (y > 280) { doc.addPage(); y = 20; } doc.text(l, M + indent, y); y += step; }
  };
  const heading = (s: string) => { y += 4; text(s.toUpperCase(), M, 8.5, accent, "bold"); y += 2; doc.setDrawColor(226, 229, 235); doc.line(M, y, W - M, y); y += 5.5; };
  const bullets = (items: string[]) => items.forEach((s) => { doc.setFillColor(...accent); doc.circle(M + 1.2, y - 1.3, 0.7, "F"); para(s, 10.5, ink, 5); y += 1.4; });

  text(APP_NAME, M, 11, ink, "bold");
  text(SLOGAN, W - M, 9, muted, "normal", { align: "right" });
  y += 10;
  text(`RESUMEN EJECUTIVO · ${date(f.generatedAt)}`, M, 8.5, muted);
  y += 8;
  text(f.scope, M, 20, ink, "bold");
  y += 8;
  if (t) { para(t.headline, 12, ink, 0, 1.4); y += 1; }

  heading("Cifras clave");
  for (const x of keyFigures(f)) {
    text(x.k, M, 10.5, muted);
    text(x.v, W - M, 10.5, x.n == null || x.n === 0 ? ink : x.n > 0 ? [21, 128, 61] : [180, 35, 24], "bold", { align: "right" });
    y += 6.2;
  }
  if (t) {
    heading("Lo importante");
    bullets(t.highlights);
    if (t.watch.length) { heading("Para revisar"); bullets(t.watch); }
  }
  heading("Dónde está la plata");
  para(f.composition.map((g) => `${g.label} ${pct(g.weight, false)}`).join("  ·  "), 10.5);
  y += 2;
  for (const p of f.top) {
    text(`${p.symbol}${p.portfolio ? `  ·  ${p.portfolio}` : ""}`, M, 10.5, ink);
    text(`${money(p.value, f.currency)}  ·  ${pct(p.weight, false)}`, W - M, 10.5, ink, "normal", { align: "right" });
    y += 6;
  }
  y += 4;
  para(`Cifras calculadas por la app con los últimos documentos cargados y precios al día; el texto lo redacta una IA a partir de esas cifras. Es información, no una recomendación de inversión.${f.excluded.length ? ` No incluye ${f.excluded.join(", ")} por estar en otra moneda.` : ""}`, 8, muted);
  return doc;
}
