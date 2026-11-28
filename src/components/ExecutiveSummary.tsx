"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, goToLogin } from "@/lib/http";
import { date, money, moneySigned, pct, tone } from "@/lib/format";
import type { SummaryFacts, SummaryText } from "@/lib/summary";

type Result = { facts: SummaryFacts; text: SummaryText | null };
const KEY = (scope: string) => `resumen:${scope}`;

/** Cifras clave, en el mismo orden en la pantalla y en el PDF. */
export function keyFigures(f: SummaryFacts): { k: string; v: string; n?: number | null }[] {
  const c = f.currency;
  return [
    { k: "Valor total", v: money(f.total, c) },
    ...(f.dayChange != null ? [{ k: "Hoy", v: `${moneySigned(f.dayChange, c)} (${pct(f.dayChangePct)})`, n: f.dayChange }] : []),
    ...(f.net != null ? [{ k: "Resultado vs aportes", v: `${moneySigned(f.net, c)}${f.netPct != null ? ` (${pct(f.netPct)})` : ""}`, n: f.net }] : []),
    ...(f.unrealized != null ? [{ k: "Resultado no realizado", v: `${moneySigned(f.unrealized, c)}${f.unrealizedPct != null ? ` (${pct(f.unrealizedPct)})` : ""}`, n: f.unrealized }] : []),
    { k: "Liquidez", v: `${money(f.cash, c)} (${pct(f.cashPct, false)})` },
    ...(f.income ? [{ k: `Dividendos e intereses ${f.generatedAt.slice(0, 4)}`, v: money(f.income, c) }] : []),
    ...(f.benchmark ? [{ k: `Contra ${f.benchmark.symbol}`, v: moneySigned(f.benchmark.diff, c), n: f.benchmark.diff }] : []),
  ];
}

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
        <>
          <article className="card stack summary">
            <header className="stack-sm" style={{ gap: 2 }}>
              <span className="xs muted" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>Resumen ejecutivo · {date(f.generatedAt)}</span>
              <h1 style={{ fontFamily: "var(--display)", fontSize: 22, letterSpacing: "-0.01em", margin: 0 }}>{f.scope}</h1>
            </header>
            {t && <p className="summary-lead">{t.headline}</p>}

            <div className="summary-figures">
              {keyFigures(f).map((x) => (
                <div key={x.k}><span className="xs muted">{x.k}</span><span className={`strong num ${tone(x.n)}`}>{x.v}</span></div>
              ))}
            </div>

            {t ? (
              <>
                <section className="stack-sm">
                  <h2 className="h2">Lo importante</h2>
                  <ul className="summary-list">{t.highlights.map((x, i) => <li key={i}>{x}</li>)}</ul>
                </section>
                {t.watch.length > 0 && (
                  <section className="stack-sm">
                    <h2 className="h2">Para revisar</h2>
                    <ul className="summary-list watch">{t.watch.map((x, i) => <li key={i}>{x}</li>)}</ul>
                  </section>
                )}
              </>
            ) : (
              <div className="notice small">No se pudo generar la redacción con IA en este momento. Las cifras de arriba están completas; tocá «Generar de nuevo» para intentarlo otra vez.</div>
            )}

            <section className="stack-sm">
              <h2 className="h2">Dónde está la plata</h2>
              <div className="small" style={{ lineHeight: 1.6 }}>{f.composition.map((g) => `${g.label} ${pct(g.weight, false)}`).join(" · ")}</div>
              {f.top.length > 0 && (
                <div className="stack-sm" style={{ gap: 0 }}>
                  {f.top.map((p) => (
                    <div key={`${p.symbol}-${p.portfolio ?? ""}`} className="row small" style={{ padding: "7px 0", borderTop: "1px solid var(--line-soft)" }}>
                      <span className="ellipsis"><b>{p.symbol}</b>{p.portfolio ? <span className="muted"> · {p.portfolio}</span> : null}</span>
                      <span className="num" style={{ flex: "none" }}>{money(p.value, f.currency)} <span className="muted">· {pct(p.weight, false)}</span></span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <p className="xs muted" style={{ margin: 0, lineHeight: 1.5 }}>
              Cifras calculadas por la app con los últimos documentos cargados y precios al día; el texto lo redacta una IA a partir de esas cifras. Es información, no una recomendación de inversión.
              {f.excluded.length > 0 ? ` No incluye ${f.excluded.join(", ")} por estar en otra moneda.` : ""}
            </p>
          </article>

          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="btn primary" style={{ flex: 1 }} onClick={download} disabled={saving}>{saving ? "Generando PDF…" : "Descargar PDF"}</button>
            <button type="button" className="btn" style={{ flex: 1 }} onClick={() => generate(true)}>Generar de nuevo</button>
          </div>
        </>
      )}
    </>
  );
}
