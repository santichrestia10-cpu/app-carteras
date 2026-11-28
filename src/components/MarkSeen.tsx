"use client";
import { useEffect } from "react";
import { markReportSeen } from "@/app/actions";

/** Al abrir un reporte, lo marca como visto (se hace desde el navegador para que no lo marque una precarga). */
export default function MarkSeen({ id }: { id: string }) {
  useEffect(() => { void markReportSeen(id); }, [id]);
  return null;
}
