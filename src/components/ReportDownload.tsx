"use client";
import { useState } from "react";
import type { SummaryFacts, SummaryText } from "@/lib/summary";

/** Descarga el PDF de un reporte guardado (se arma en el navegador, igual que el del resumen). */
export default function ReportDownload({ facts, text, label }: { facts: SummaryFacts; text: SummaryText | null; label: string }) {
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
  return <button type="button" className="link-btn" style={{ padding: 0 }} disabled={busy} onClick={download}>{busy ? "Armando…" : "PDF"}</button>;
}
