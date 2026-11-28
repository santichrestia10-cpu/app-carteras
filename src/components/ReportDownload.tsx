"use client";
import { useState } from "react";
import type { SummaryFacts, SummaryText } from "@/lib/summary";

/** Descarga el PDF de un reporte guardado (se arma en el navegador, igual que el del resumen). */
export default function ReportDownload({ facts, text, label, variant = "link" }: { facts: SummaryFacts; text: SummaryText | null; label: string; variant?: "link" | "button" }) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      const { summaryPdf } = await import("@/lib/summaryPdf");
      (await summaryPdf(facts, text)).save(`Resumen ${label}.pdf`.replace(/[^\w .áéíóúñÁÉÍÓÚÑ-]/g, ""));
    } finally {
      setBusy(false);
    }
  }
  if (variant === "button") return <button type="button" className="btn primary" style={{ flex: 1 }} disabled={busy} onClick={download}>{busy ? "Generando PDF…" : "Descargar PDF"}</button>;
  return <button type="button" className="link-btn" style={{ padding: 0 }} disabled={busy} onClick={download}>{busy ? "Armando…" : "PDF"}</button>;
}
