"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, goToLogin } from "@/lib/http";
import type { SummaryFacts, SummaryText } from "@/lib/summary";
import SummaryView from "@/components/SummaryView";

type Result = { facts: SummaryFacts; text: SummaryText | null };
const KEY = (scope: string) => `resumen2:${scope}`;

export default function ExecutiveSummary({ scope, options }: { scope: string; options: { id: string; name: string }[] }) {
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState(false);
  const [saving, setSaving] = useState(false);

  const generate = useCallback(async (fresh: boolean) => {
    setError(null);
    if (!fresh) {
      // En la misma visita no se vuelve a generar al entrar y salir.
      try {
        const saved = sessionStorage.getItem(KEY(scope));
        if (saved) { setRes(JSON.parse(saved)); setLoading(false); return; }
      } catch { /* sin almacenamiento: se genera */ }
    }
    setLoading(true);
    try {
      const out = await api<Result>("/api/resumen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scope }), timeoutMs: 70_000 });
      setRes(out);
      try { sessionStorage.setItem(KEY(scope), JSON.stringify(out)); } catch { /* no pasa nada */ }
    } catch (e) {
      if (e instanceof ApiError && e.session) setSession(true);
      setError((e as Error).message || "No se pudo armar el resumen. Probá de nuevo.");
    } finally {
      setLoading(false);
    }
  }, [scope]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- se pide al entrar a la pantalla
  useEffect(() => { void generate(false); }, [generate]);

  async function download() {
    if (!res || saving) return;
    setSaving(true);
    try {
      const { summaryPdf } = await import("@/lib/summaryPdf");
      (await summaryPdf(res.facts, res.text)).save(`Resumen ${res.facts.scope} ${res.facts.generatedAt}.pdf`.replace(/[^\w .áéíóúñÁÉÍÓÚÑ-]/g, ""));
    } catch {
      setError("No se pudo generar el PDF. Probá de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  const f = res?.facts;
  const t = res?.text;
  return (
    <>
      {options.length > 1 && (
        <nav className="chips" aria-label="De qué querés el resumen">
          {options.map((o) => <Link key={o.id} href={`/resumen?de=${o.id}`} replace className="chip" aria-current={o.id === scope ? "page" : undefined} style={{ display: "inline-flex", alignItems: "center", textDecoration: "none", color: "inherit" }}>{o.name}</Link>)}
        </nav>
      )}

      {loading && (
        <section className="card stack" style={{ alignItems: "center", padding: "40px 20px", textAlign: "center" }} role="status">
          <span className="spinner" aria-hidden="true" style={{ width: 28, height: 28 }} />
          <span className="strong">Armando tu resumen…</span>
          <span className="small muted">Se calculan las cifras con precios al día y la IA redacta lo importante. Suele tardar unos segundos.</span>
        </section>
      )}

      {!loading && error && (
        <div className="error stack-sm" role="alert">
          <span>{error}</span>
          {session ? <button type="button" className="btn" onClick={goToLogin}>Ingresar de nuevo</button> : <button type="button" className="btn" onClick={() => generate(true)}>Reintentar</button>}
        </div>
      )}

      {!loading && f && (
        <SummaryView facts={f} text={t ?? null} retryHint="tocá «Generar de nuevo» para intentarlo otra vez"
          actions={<>
            <button type="button" className="btn primary" style={{ flex: 1 }} onClick={download} disabled={saving}>{saving ? "Generando PDF…" : "Descargar PDF"}</button>
            <button type="button" className="btn" style={{ flex: 1 }} onClick={() => generate(true)}>Generar de nuevo</button>
          </>} />
      )}
    </>
  );
}
