"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { setMonthlyReport } from "@/app/actions";
import { api, ApiError, goToLogin } from "@/lib/http";

/** Reporte mensual por mail: cada usuario lo activa acá (apagado por defecto) y puede pedir uno de prueba. */
export default function ReportSettings({ email, enabled, mailReady, count }: { email: string; enabled: boolean; mailReady: boolean; count: number }) {
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  function toggle() {
    const next = !on;
    setOn(next); setError(null); setNote(null);
    start(async () => {
      const r = await setMonthlyReport(next);
      if (r?.error) { setOn(!next); setError(r.error); }
    });
  }

  async function test() {
    setTesting(true); setError(null); setNote(null);
    try {
      const r = await api<{ to: string }>("/api/reportes/prueba", { method: "POST", timeoutMs: 70_000, retries: 0 });
      setNote(`Listo: te lo mandamos a ${r.to}. Si no lo ves en unos minutos, mirá en correo no deseado.`);
    } catch (e) {
      if (e instanceof ApiError && e.session) { goToLogin(); return; }
      setError((e as Error).message || "No se pudo enviar. Probá de nuevo.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="card stack">
      <div className="row" style={{ alignItems: "flex-start", gap: 14 }}>
        <div className="stack-sm" style={{ minWidth: 0 }}>
          <h2 className="h2" id="reporte-mensual">Reporte mensual por mail</h2>
          <span className="xs muted" style={{ lineHeight: 1.5 }}>El día 1 de cada mes te mandamos a <b>{email}</b> el resumen ejecutivo de todo tu patrimonio, con el PDF adjunto.</span>
        </div>
        <button type="button" role="switch" aria-checked={on} aria-labelledby="reporte-mensual" className="switch" disabled={pending} onClick={toggle}><span /></button>
      </div>
      {!mailReady && <div className="notice small">El envío de mails todavía no está configurado en la app. Podés dejarlo activado: los reportes se guardan igual y empiezan a llegar cuando se configure.</div>}
      {error && <div className="error" role="alert">{error}</div>}
      {note && <div className="notice small" role="status">{note}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" style={{ height: 42, fontSize: 14 }} disabled={testing || !mailReady} onClick={test}>
          {testing ? <><span className="spinner" aria-hidden="true" /> Armando y enviando…</> : "Enviarme uno de prueba"}
        </button>
        <Link href="/reportes" className="btn" style={{ height: 42, fontSize: 14 }}>Reportes anteriores{count ? ` (${count})` : ""}</Link>
      </div>
    </section>
  );
}
