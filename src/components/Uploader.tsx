"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { DOCUMENT_KIND_LABEL, type CanonicalImport, type DocumentKind, type HistoryPoint } from "@/lib/model";
import type { Issue, Reconciliation } from "@/lib/reconcile";
import { describeIssue } from "@/lib/reconcile";
import { date, money, qty } from "@/lib/format";
import { Alert, Check, Upload } from "./icons";

type DocInfo = { id?: string; fileName: string; kind: DocumentKind; method: "tabular" | "ai"; warnings: string[]; holdings: number; transactions: number; asOf: string | null };
type Analysis = { documents: DocInfo[]; batch: CanonicalImport; history: HistoryPoint[]; reconciliation: Reconciliation; previousAsOf: string | null };

export default function Uploader({ portfolioId, currency, aiEnabled }: { portfolioId: string; currency: string; aiEnabled: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<"analyzing" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Analysis | null>(null);
  const [asOf, setAsOf] = useState("");
  const [splits, setSplits] = useState<Record<string, boolean>>({});
  const [cashGap, setCashGap] = useState(false);
  const step = res ? 2 : 1;

  function add(list: FileList | null) {
    if (!list) return;
    setFiles((cur) => [...cur, ...Array.from(list)].slice(0, 10));
    setRes(null);
  }

  async function analyze() {
    setBusy("analyzing"); setError(null);
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    try {
      const r = await fetch(`/api/carteras/${portfolioId}/importar`, { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setRes(j);
      setAsOf(j.batch.asOf ?? "");
      setSplits(Object.fromEntries((j.reconciliation.issues as Issue[]).filter((i) => i.kind === "split" || i.kind === "reverse_split").map((i) => [(i as { symbol: string }).symbol, true])));
    } catch (e) {
      setError((e as Error).message || "No se pudieron leer los archivos.");
    }
    setBusy(null);
  }

  async function save() {
    if (!res) return;
    setBusy("saving"); setError(null);
    try {
      const r = await fetch(`/api/carteras/${portfolioId}/importar/confirmar`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          documentIds: res.documents.map((d) => d.id).filter(Boolean),
          kinds: res.documents.filter((d) => d.kind !== "unknown").map((d) => d.kind),
          batch: { ...res.batch, asOf: asOf || res.batch.asOf },
          history: res.history,
          decisions: { acceptSplits: Object.entries(splits).filter(([, v]) => v).map(([k]) => k), recordCashGap: cashGap },
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      router.push(`/carteras/${portfolioId}`);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  const b = res?.batch;
  const issues = res?.reconciliation.issues ?? [];
  const needsDate = Boolean(b && b.holdings.length && !asOf);
  const nothing = res && !b?.holdings.length && !res.reconciliation.newTransactions.length && !res.history.length;

  return (
    <>
      <ol className="steps">
        <li className={step >= 1 ? "on" : ""}>1. Subir</li>
        <li className={step >= 2 ? "on" : ""}>2. Revisar</li>
        <li>3. Confirmar</li>
      </ol>

      {!res && (
        <>
          <label className={`dropzone${drag ? " drag" : ""}`} htmlFor="archivos"
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
            <span style={{ color: "var(--accent)" }}><Upload size={30} /></span>
            <span className="strong">Subí lo que te da tu broker o banco</span>
            <span className="small muted" style={{ lineHeight: 1.45 }}>
              Excel o CSV{aiEnabled ? ", PDF o una foto del resumen" : ""}. Tenencias, movimientos o resultados: la app detecta qué es cada archivo.
            </span>
            <input ref={input} id="archivos" type="file" multiple hidden onChange={(e) => add(e.target.files)}
              accept={aiEnabled ? ".xlsx,.xlsm,.csv,.tsv,.pdf,.png,.jpg,.jpeg,.webp,.json,.txt" : ".xlsx,.xlsm,.csv,.tsv,.json"} />
          </label>
          {!aiEnabled && <p className="xs muted" style={{ margin: 0 }}>La lectura de PDF e imágenes se activa cuando se configura la clave de IA.</p>}
          {files.length > 0 && (
            <div className="stack-sm" style={{ gap: 8 }}>
              {files.map((f, i) => (
                <div key={i} className="card file-row" style={{ padding: 12 }}>
                  <span className="file-badge">{f.name.split(".").pop()?.toUpperCase().slice(0, 4)}</span>
                  <span className="small strong ellipsis" style={{ flex: 1 }}>{f.name}</span>
                  <button type="button" className="link-btn" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Quitar</button>
                </div>
              ))}
            </div>
          )}
          <button className="btn primary block" disabled={!files.length || busy != null} onClick={analyze}>
            {busy === "analyzing" ? <><span className="spinner" aria-hidden="true" /> Leyendo archivos…</> : "Leer archivos"}
          </button>
        </>
      )}

      {res && b && (
        <>
          <div className="stack-sm" style={{ gap: 8 }}>
            {res.documents.map((d, i) => (
              <div key={i} className="card file-row" style={{ padding: 12, alignItems: "flex-start" }}>
                <span className="file-badge">{d.fileName.split(".").pop()?.toUpperCase().slice(0, 4)}</span>
                <div className="stack-sm ellipsis" style={{ flex: 1, gap: 2 }}>
                  <span className="small strong ellipsis">{d.fileName}</span>
                  <span className="xs muted">
                    {d.kind === "unknown" ? "No se pudo leer" : `${DOCUMENT_KIND_LABEL[d.kind]}${d.asOf ? ` al ${date(d.asOf)}` : ""} · ${d.holdings ? `${d.holdings} posiciones` : `${d.transactions} movimientos`}${d.method === "ai" ? " · leído con IA" : ""}`}
                  </span>
                  {d.warnings.slice(0, 1).map((w, j) => <span key={j} className="xs" style={{ color: "#b45309", whiteSpace: "normal" }}>{w}</span>)}
                  {d.warnings.length > 1 && (
                    <details className="xs" style={{ color: "#b45309", whiteSpace: "normal" }}>
                      <summary style={{ cursor: "pointer" }}>Ver {d.warnings.length - 1} nota{d.warnings.length > 2 ? "s" : ""} más</summary>
                      <ul style={{ margin: "6px 0 0", paddingLeft: 16, display: "flex", flexDirection: "column", gap: 4 }}>
                        {d.warnings.slice(1).map((w, j) => <li key={j}>{w}</li>)}
                      </ul>
                    </details>
                  )}
                </div>
                <span style={{ color: d.kind === "unknown" ? "var(--neg)" : "var(--pos)" }}>{d.kind === "unknown" ? <Alert size={20} /> : <Check size={20} />}</span>
              </div>
            ))}
          </div>

          <section className="card stack">
            <h2 className="h2">Lo que encontramos</h2>
            <div className="stack-sm small" style={{ gap: 0 }}>
              <Line k="Plataforma" v={b.platform ?? "No identificada"} />
              <div className="row" style={{ padding: "9px 0", borderBottom: "1px solid var(--line-soft)", alignItems: "center" }}>
                <label htmlFor="asof" className="muted">Fecha del corte</label>
                {b.holdings.length ? <input id="asof" type="date" className="input" style={{ width: "auto", height: 38 }} value={asOf} onChange={(e) => setAsOf(e.target.value)} /> : <span className="strong">Sin tenencias</span>}
              </div>
              <Line k="Moneda" v={b.currency} />
              {b.holdings.length > 0 && <Line k="Posiciones" v={`${b.holdings.filter((h) => h.assetType !== "cash").length}`} />}
              {b.cash != null && <Line k="Liquidez" v={money(b.cash, currency)} />}
              <Line k="Movimientos nuevos" v={res.reconciliation.newTransactions.length ? `${res.reconciliation.newTransactions.length}` : "Ninguno"} />
              {res.reconciliation.duplicates > 0 && <Line k="Ya cargados antes" v={`${res.reconciliation.duplicates} (se ignoran)`} />}
              {res.history.length > 0 && <Line k="Cortes históricos" v={`${res.history.length}`} />}
            </div>
          </section>

          {issues.map((i, k) => (
            <section key={k} className="notice stack-sm" style={{ gap: 10 }}>
              <div style={{ display: "flex", gap: 10 }}><span style={{ color: "#b45309", flex: "none" }}><Alert size={20} /></span><span>{describeIssue(i, qty)}</span></div>
              {(i.kind === "split" || i.kind === "reverse_split") && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className={`btn ${splits[i.symbol] ? "dark" : ""}`} style={{ flex: 1, height: 44 }} onClick={() => setSplits({ ...splits, [i.symbol]: true })}>Sí, registrarlo</button>
                  <button type="button" className={`btn ${!splits[i.symbol] ? "dark" : ""}`} style={{ flex: 1, height: 44 }} onClick={() => setSplits({ ...splits, [i.symbol]: false })}>No</button>
                </div>
              )}
              {i.kind === "cash_gap" && (
                <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input type="checkbox" checked={cashGap} onChange={(e) => setCashGap(e.target.checked)} /> Registrar la diferencia como {i.diff > 0 ? "interés" : "gasto"}
                </label>
              )}
            </section>
          ))}

          {res.reconciliation.newTransactions.length > 0 && (
            <details className="card">
              <summary className="small strong" style={{ cursor: "pointer" }}>Ver movimientos nuevos ({res.reconciliation.newTransactions.length})</summary>
              <div className="stack-sm" style={{ marginTop: 10 }}>
                {res.reconciliation.newTransactions.slice(0, 200).map((t, k) => (
                  <div key={k} className="row xs"><span className="ellipsis">{date(t.date)} · {t.symbol ?? ""} {t.description ?? t.type}</span><span className="num">{money(t.amount, currency, 2)}</span></div>
                ))}
              </div>
            </details>
          )}

          {error && <div className="error">{error}</div>}
          {nothing ? (
            <div className="error">No hay nada nuevo para guardar en estos archivos.</div>
          ) : (
            <button className="btn primary block" disabled={busy != null || needsDate} onClick={save}>{busy === "saving" ? "Guardando…" : "Confirmar y actualizar cartera"}</button>
          )}
          {needsDate && <span className="xs muted" style={{ textAlign: "center" }}>Indicá la fecha del corte para poder guardarlo.</span>}
          {b.holdings.length > 0 && asOf && <span className="xs muted" style={{ textAlign: "center" }}>Se guarda como corte del {date(asOf)} en el historial.</span>}
          <button type="button" className="link-btn" style={{ alignSelf: "center" }} onClick={() => { setRes(null); setFiles([]); }}>Empezar de nuevo</button>
        </>
      )}
      {!res && error && <div className="error">{error}</div>}
    </>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return <div className="row" style={{ padding: "9px 0", borderBottom: "1px solid var(--line-soft)" }}><span className="muted">{k}</span><span className="strong">{v}</span></div>;
}
