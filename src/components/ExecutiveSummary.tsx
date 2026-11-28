"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, goToLogin } from "@/lib/http";
import { date, money, pct, tone } from "@/lib/format";
import type { SummaryFacts, SummaryPoint, SummaryText } from "@/lib/summary";
import { figures, slices, today, type Slice } from "@/lib/summaryView";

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
        <div className="sum-grid">
          <div className="sum-side">
          {/* 1. De un vistazo: cuánto vale, cómo viene y dónde está la plata */}
          <article className="card stack summary">
            <header className="stack-sm" style={{ gap: 4 }}>
              <span className="xs muted" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>{f.scope} · {date(f.generatedAt)}</span>
              <span className="big">{money(f.total, f.currency)}</span>
              {today(f) && <span className={`strong small ${tone(f.dayChange)}`}>{today(f)}</span>}
            </header>
            {t && <p className="summary-lead">{t.headline}</p>}
            <Donut slices={slices(f)} currency={f.currency} />
            <div className="summary-figures">
              {figures(f).map((x) => (
                <div key={x.k}>
                  <span className="xs muted">{x.k}</span>
                  <span className={`strong num ${tone(x.n)}`}>{x.v}</span>
                  {x.sub && <span className="xs muted">{x.sub}</span>}
                </div>
              ))}
            </div>
          </article>

          <div className="sum-actions">
            <button type="button" className="btn primary" style={{ flex: 1 }} onClick={download} disabled={saving}>{saving ? "Generando PDF…" : "Descargar PDF"}</button>
            <button type="button" className="btn" style={{ flex: 1 }} onClick={() => generate(true)}>Generar de nuevo</button>
          </div>
          </div>
          <div className="sum-main">
          {/* 2. La lectura: lo importante y qué mirar */}
          {t ? (
            <>
              <Points title="Lo importante" items={t.highlights} />
              {t.watch.length > 0 && <Points title="Para revisar" items={t.watch} warn />}
            </>
          ) : (
            <div className="notice small">No se pudo generar la redacción con IA en este momento. Las cifras están completas; tocá «Generar de nuevo» para intentarlo otra vez.</div>
          )}

          {/* 3. El detalle: las posiciones que más pesan */}
          {f.top.length > 0 && (
            <section className="card stack">
              <h2 className="h2">Mayores posiciones</h2>
              <div className="stack-sm" style={{ gap: 12 }}>
                {f.top.map((p) => (
                  <div key={`${p.symbol}-${p.portfolio ?? ""}`} className="stack-sm" style={{ gap: 5 }}>
                    <div className="row small">
                      <span className="ellipsis"><b>{p.symbol}</b>{p.portfolio ? <span className="muted"> · {p.portfolio}</span> : null}</span>
                      <span className="num" style={{ flex: "none" }}>{money(p.value, f.currency)}{p.pnlPct != null ? <span className={`xs ${tone(p.pnlPct)}`}> {pct(p.pnlPct)}</span> : null}</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div className="track" style={{ flex: 1, height: 6, borderRadius: 3 }}><div style={{ width: `${(p.weight / f.top[0].weight) * 100}%` }} /></div>
                      <span className="xs muted num" style={{ flex: "none", width: 44, textAlign: "right" }}>{pct(p.weight, false)}</span>
                    </div>
                  </div>
                ))}
              </div>
              {f.positions > f.top.length && <span className="xs muted">Son {f.top.length} de {f.positions} posiciones. El porcentaje de color es el resultado de cada una sobre su costo.</span>}
            </section>
          )}

          <p className="xs muted" style={{ margin: 0, lineHeight: 1.5 }}>
            Cifras calculadas por la app con los últimos documentos cargados y precios al día; el texto lo redacta una IA a partir de esas cifras. Es información, no una recomendación de inversión.
            {f.excluded.length > 0 ? ` No incluye ${f.excluded.join(", ")} por estar en otra moneda.` : ""}
          </p>

          </div>
        </div>
      )}
    </>
  );
}

/** Gráfico de anillo con la composición y su leyenda al lado. */
function Donut({ slices: list, currency }: { slices: Slice[]; currency: string }) {
  if (!list.length) return null;
  const total = list.reduce((s, x) => s + x.weight, 0) || 1;
  const r = 15.915; // radio con circunferencia 100: cada tramo mide su porcentaje
  const arcs = list.map((s, i) => ({ ...s, share: (s.weight / total) * 100, start: list.slice(0, i).reduce((a, x) => a + (x.weight / total) * 100, 0) }));
  return (
    <figure className="summary-chart">
      <svg viewBox="0 0 42 42" role="img" aria-label={`Composición: ${list.map((s) => `${s.label} ${pct(s.weight, false)}`).join(", ")}`}>
        {arcs.map((s) => (
          <circle key={s.label} cx="21" cy="21" r={r} fill="none" stroke={s.color} strokeWidth="6.5"
            strokeDasharray={`${Math.max(s.share - 0.6, 0.2)} ${100 - Math.max(s.share - 0.6, 0.2)}`} strokeDashoffset={25 - s.start} />
        ))}
        <text x="21" y="20.2" textAnchor="middle" className="summary-chart-top">{pct(list[0].weight, false)}</text>
        <text x="21" y="24.6" textAnchor="middle" className="summary-chart-sub">{list[0].label.length > 12 ? `${list[0].label.slice(0, 11)}…` : list[0].label}</text>
      </svg>
      <figcaption>
        <span className="xs muted" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>Dónde está la plata</span>
        {list.map((s) => (
          <div key={s.label} className="row small">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}><i className="dot" style={{ background: s.color }} /><span className="ellipsis">{s.label}</span></span>
            <span className="num" style={{ flex: "none" }}><span className="muted xs summary-wide">{money(s.value, currency)} </span><b>{pct(s.weight, false)}</b></span>
          </div>
        ))}
      </figcaption>
    </figure>
  );
}

function Points({ title, items, warn = false }: { title: string; items: SummaryPoint[]; warn?: boolean }) {
  return (
    <section className="card stack">
      <h2 className="h2">{title}</h2>
      <ol className={`summary-points${warn ? " warn" : ""}`}>
        {items.map((x, i) => (
          <li key={i}>
            <span className="summary-n" aria-hidden="true">{warn ? "!" : i + 1}</span>
            <div className="stack-sm" style={{ gap: 2 }}>
              {x.title && <b>{x.title}</b>}
              <span>{x.text}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
