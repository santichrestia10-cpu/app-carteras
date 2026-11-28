"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { setMonthlyReport } from "@/app/actions";
import PushToggle from "@/components/PushToggle";

/**
 * Reporte mensual: cada usuario lo activa acá (apagado por defecto). El día 1 se arma solo, llega un aviso
 * al dispositivo y queda en la app para verlo o descargarlo en PDF. (Por ahora no se manda por mail.)
 */
export default function ReportSettings({ enabled, count }: { enabled: boolean; count: number }) {
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    const next = !on;
    setOn(next); setError(null);
    start(async () => {
      const r = await setMonthlyReport(next);
      if (r?.error) { setOn(!next); setError(r.error); }
    });
  }

  return (
    <section className="card stack">
      <div className="row" style={{ alignItems: "flex-start", gap: 14 }}>
        <div className="stack-sm" style={{ minWidth: 0 }}>
          <h2 className="h2" id="reporte-mensual">Reporte mensual</h2>
          <span className="xs muted" style={{ lineHeight: 1.5 }}>El día 1 de cada mes armamos el resumen ejecutivo de todo tu patrimonio. Te avisamos con una notificación y lo ves en la app o lo descargás en PDF.</span>
        </div>
        <button type="button" role="switch" aria-checked={on} aria-labelledby="reporte-mensual" className="switch" disabled={pending} onClick={toggle}><span /></button>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {on && <PushToggle bare onMessage="Listo: el aviso del reporte te va a llegar a este dispositivo." note="Sin avisos activados, el reporte igual te espera en el Inicio de la app." />}
      <Link href="/reportes" className="btn" style={{ height: 42, fontSize: 14, alignSelf: "flex-start" }}>Reportes anteriores{count ? ` (${count})` : ""}</Link>
    </section>
  );
}
