/**
 * El resumen ejecutivo en un PDF de una página, armado en el navegador (no se
 * manda nada a ningún servidor). Se carga solo cuando se toca "Descargar".
 * Sigue el mismo orden que la pantalla: valor, gráfico, cifras, lectura y posiciones.
 */
import { jsPDF } from "jspdf";
import { APP_NAME, SLOGAN } from "./brand";
import { date, money, pct } from "./format";
import type { SummaryFacts, SummaryPoint, SummaryText } from "./summary";
import { figures, slices, today } from "./summaryView";

type RGB = [number, number, number];

/** Las fuentes del PDF no traen algunos signos (menos tipográfico, comillas curvas): se pasan a su versión simple. */
export const plain = (s: string) => s
  .replace(/[−–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/…/g, "...").replace(/[   ]/g, " ").replace(/[^\x20-\x7e¡-ÿ]/g, "");

const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;

export async function summaryPdf(f: SummaryFacts, t: SummaryText | null): Promise<jsPDF> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 18, width = W - M * 2;
  let y = 20;
  const ink: RGB = [14, 23, 38], muted: RGB = [91, 100, 114], accent: RGB = [30, 64, 175], pos: RGB = [21, 128, 61], neg: RGB = [180, 35, 24], line: RGB = [226, 229, 235];
  const toneOf = (n?: number | null): RGB => (n == null || n === 0 ? ink : n > 0 ? pos : neg);
  const text = (s: string, x: number, yy: number, size: number, color: RGB = ink, style: "normal" | "bold" = "normal", align?: "right") => {
    doc.setFont("helvetica", style); doc.setFontSize(size); doc.setTextColor(...color);
    doc.text(plain(s), x, yy, align ? { align } : undefined);
  };
  const wrap = (s: string, size: number, w: number, style: "normal" | "bold" = "normal") => {
    doc.setFont("helvetica", style); doc.setFontSize(size);
    return doc.splitTextToSize(plain(s), w) as string[];
  };
  const para = (s: string, x: number, size: number, w: number, color: RGB = ink, lead = 1.42) => {
    const step = size * 0.3528 * lead;
    for (const l of wrap(s, size, w)) { text(l, x, y, size, color); y += step; }
  };
  const heading = (s: string) => { y += 3; text(s.toUpperCase(), M, y, 8.5, accent, "bold"); y += 2; doc.setDrawColor(...line); doc.line(M, y, W - M, y); y += 6; };

  // Encabezado
  text(APP_NAME, M, y, 11, ink, "bold");
  text(SLOGAN, W - M, y, 9, muted, "normal", "right");
  y += 11;
  text(`RESUMEN EJECUTIVO  ·  ${f.scope.toUpperCase()}  ·  ${date(f.generatedAt)}`, M, y, 8.5, muted);
  y += 11;
  text(money(f.total, f.currency), M, y, 26, ink, "bold");
  const td = today(f);
  if (td) text(td, W - M, y, 11, toneOf(f.dayChange), "bold", "right");
  y += 8;
  if (t) { para(t.headline, M, 11.5, width); y += 1; }

  // Gráfico de composición (anillo) con la leyenda al lado
  heading("Dónde está la plata");
  const list = slices(f);
  const total = list.reduce((s, x) => s + x.weight, 0) || 1;
  const cx = M + 19, cy = y + 17, R = 17, r = 10.5;
  let a = -Math.PI / 2;
  for (const s of list) {
    const span = (s.weight / total) * Math.PI * 2;
    const a0 = a + 0.012, a1 = a + Math.max(span - 0.012, 0.02), steps = Math.max(4, Math.ceil(span * 16));
    const pts: [number, number][] = [];
    for (let i = 0; i <= steps; i++) { const k = a0 + ((a1 - a0) * i) / steps; pts.push([cx + R * Math.cos(k), cy + R * Math.sin(k)]); }
    for (let i = steps; i >= 0; i--) { const k = a0 + ((a1 - a0) * i) / steps; pts.push([cx + r * Math.cos(k), cy + r * Math.sin(k)]); }
    doc.setFillColor(...rgb(s.color));
    doc.lines(pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]), pts[0][0], pts[0][1], [1, 1], "F", true);
    a += span;
  }
  // En el centro, el tramo más grande.
  doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(...ink);
  doc.text(plain(pct(list[0].weight, false)), cx, cy + 0.2, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(6.5); doc.setTextColor(...muted);
  doc.text(plain(list[0].label.length > 14 ? `${list[0].label.slice(0, 13)}...` : list[0].label), cx, cy + 3.6, { align: "center" });
  const lx = M + 46;
  let ly = y + Math.max(0, (34 - list.length * 6.2) / 2) + 4;
  for (const s of list) {
    doc.setFillColor(...rgb(s.color)); doc.circle(lx + 1.2, ly - 1.2, 1.2, "F");
    text(s.label, lx + 5, ly, 10.5, ink);
    text(money(s.value, f.currency), W - M - 20, ly, 10, muted, "normal", "right");
    text(pct(s.weight, false), W - M, ly, 10.5, ink, "bold", "right");
    ly += 6.2;
  }
  y = Math.max(y + 36, ly) + 1;

  // Cifras en dos columnas
  heading("Cifras clave");
  const figs = figures(f), colW = width / 2;
  figs.forEach((x, i) => {
    const x0 = M + (i % 2) * colW, yy = y + Math.floor(i / 2) * 13.5;
    text(x.k, x0, yy, 8.5, muted);
    text(x.v, x0, yy + 5.2, 12.5, toneOf(x.n), "bold");
    if (x.sub) { doc.setFont("helvetica", "bold"); doc.setFontSize(12.5); const w = doc.getTextWidth(plain(x.v)); text(x.sub, x0 + w + 2.5, yy + 5.2, 8.5, muted); }
  });
  y += Math.ceil(figs.length / 2) * 13.5 - 2;

  // La lectura
  const points = (items: SummaryPoint[], warn: boolean) => items.forEach((p, i) => {
    doc.setFillColor(...(warn ? ([253, 243, 224] as RGB) : ([232, 237, 251] as RGB))); doc.circle(M + 2.6, y - 1.3, 2.6, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(...(warn ? ([180, 83, 9] as RGB) : accent));
    doc.text(warn ? "!" : String(i + 1), M + 2.6, y - 0.3, { align: "center" });
    if (p.title) { text(p.title, M + 8, y, 10.5, ink, "bold"); y += 4.8; }
    para(p.text, M + 8, 10.5, width - 8);
    y += 2.2;
  });
  if (t) {
    heading("Lo importante");
    points(t.highlights, false);
    if (t.watch.length) { heading("Para revisar"); points(t.watch, true); }
  }

  // Posiciones que más pesan, con su barra
  if (f.top.length) {
    heading("Mayores posiciones");
    for (const p of f.top) {
      text(p.symbol, M, y, 10.5, ink, "bold");
      if (p.portfolio) { doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); const w = doc.getTextWidth(plain(p.symbol)); text(p.portfolio, M + w + 2.5, y, 9, muted); }
      text(pct(p.weight, false), W - M, y, 10.5, ink, "bold", "right");
      text(money(p.value, f.currency), W - M - 16, y, 10, muted, "normal", "right");
      const bx = M + 70, bw = width - 70 - 48;
      doc.setFillColor(...line); doc.roundedRect(bx, y - 2.6, bw, 2.4, 1.2, 1.2, "F");
      doc.setFillColor(...accent); doc.roundedRect(bx, y - 2.6, Math.max(bw * (p.weight / f.top[0].weight), 2.4), 2.4, 1.2, 1.2, "F");
      y += 6.4;
    }
  }

  y = Math.max(y + 4, 272);
  para(`Cifras calculadas por la app con los últimos documentos cargados y precios al día; el texto lo redacta una IA a partir de esas cifras. Es información, no una recomendación de inversión.${f.excluded.length ? ` No incluye ${f.excluded.join(", ")} por estar en otra moneda.` : ""}`, M, 7.5, width, muted);
  return doc;
}
