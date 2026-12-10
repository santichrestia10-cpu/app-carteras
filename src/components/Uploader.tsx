"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DOCUMENT_KIND_LABEL, TX_TYPE_LABEL, type CanonicalImport, type HistoryPoint, type Transaction } from "@/lib/model";
import type { DocSummary } from "@/lib/importService";
import type { Issue, Reconciliation } from "@/lib/reconcile";
import { describeIssue } from "@/lib/reconcile";
import { api, ApiError, goToLogin } from "@/lib/http";
import { prepareFile, PrepareError, usesAi } from "@/lib/prepareFile";
import { createClient } from "@/lib/supabase/browser";
import { date, money, pct, price, qty } from "@/lib/format";
import { Alert, Check, Upload } from "./icons";

type Analysis = {
  documents: DocSummary[]; batch: CanonicalImport; history: HistoryPoint[]; reconciliation: Reconciliation; previousAsOf: string | null;
  total: number | null; previous: { asOf: string; total: number } | null;
  accounts?: { documentIds: string[]; files: string[]; symbols: string[]; platform: string | null; asOf: string | null }[];
  otherPortfolio?: boolean;
  projected?: { asOf: string; total: number } | null;
  wallet?: { symbol: string } | null;
  notes?: string[];
};
type Status = "preparing" | "uploading" | "reading" | "done" | "error";
type Item = { key: string; original: File; name: string; ai: boolean; status: Status; startedAt: number; doc?: DocSummary; error?: string; progress?: { done: number; total: number } };
type Pending = { pending: true; done: number; total: number; path: string | null };

const MAX_FILES = 20;
/** Hasta cuántos movimientos sin tenencias se muestran como "órdenes sueltas" (la captura de una compra o venta). */
const ORDER_MAX = 5;
const txKey = (t: Transaction) => [t.date, t.type, t.symbol ?? "", t.quantity ?? "", t.amount ?? ""].join("|");
/** Marca cuáles de los movimientos leídos son nuevos y cuáles ya estaban en la cartera. */
function markNew(all: Transaction[], fresh: Transaction[]): { t: Transaction; isNew: boolean }[] {
  const left = new Map<string, number>();
  for (const t of fresh) left.set(txKey(t), (left.get(txKey(t)) ?? 0) + 1);
  return all.map((t) => {
    const n = left.get(txKey(t)) ?? 0;
    if (n > 0) left.set(txKey(t), n - 1);
    return { t, isNew: n > 0 };
  });
}
const PARALLEL = 3;
/** Hasta este tamaño, si falla la subida al almacenamiento, el archivo se manda directo en el pedido. */
const DIRECT_LIMIT = 4 * 1024 * 1024;
const ACCEPT = ".xlsx,.xlsm,.xls,.csv,.tsv,.txt,.htm,.html,.json,.zip";
const ACCEPT_AI = `${ACCEPT},.pdf,image/*,.heic,.heif`;

export default function Uploader({ portfolioId, currency, aiEnabled }: { portfolioId: string; currency: string; aiEnabled: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [drag, setDrag] = useState(false);
  const [res, setRes] = useState<Analysis | null>(null);
  const [combining, setCombining] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionLost, setSessionLost] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [asOf, setAsOf] = useState("");
  const [splits, setSplits] = useState<Record<string, boolean>>({});
  const [cashGap, setCashGap] = useState(false);
  /** Carga (lista de archivos) para la que el usuario dijo "son de la misma cuenta". */
  const [sameAccount, setSameAccount] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const slots = useRef({ running: 0, waiting: [] as (() => void)[] });
  const alive = useRef(new Set<string>());
  const base = `/api/carteras/${portfolioId}/importar`;

  const patch = useCallback((key: string, p: Partial<Item>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...p } : i))), []);

  /** Lee un archivo: prepara → (caché) → sube → lee. Cada archivo va por su cuenta. */
  const run = useCallback(async (key: string, original: File, force = false) => {
    const s = slots.current;
    if (s.running >= PARALLEL) await new Promise<void>((r) => s.waiting.push(r));
    s.running++;
    try {
      if (!alive.current.has(key)) return;
      patch(key, { status: "preparing", error: undefined, startedAt: Date.now() });
      const { file, hash } = await prepareFile(original);
      const meta = { name: original.name, type: file.type || null, hash, ...(force ? { force: true } : {}) };
      const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

      // 1) ¿Ya se leyó este mismo archivo? Si sí, vuelve al instante.
      let out = await api<DocSummary | { need: true; uploadPath: string } | Pending>(`${base}/archivo`, json(meta));
      if ("need" in out) {
        if (!alive.current.has(key)) return;
        // 2) Se sube al almacenamiento privado y el servidor lo lee desde ahí.
        patch(key, { status: "uploading" });
        const up = await createClient().storage.from("documents").upload(out.uploadPath, file, { contentType: file.type || "application/octet-stream", upsert: true })
          .catch((e: Error) => ({ error: e }));
        if (!alive.current.has(key)) return;
        patch(key, { status: "reading", startedAt: Date.now() });
        if (!up.error) {
          out = await api<DocSummary | Pending>(`${base}/archivo`, json({ ...meta, path: out.uploadPath }));
        } else if (file.size <= DIRECT_LIMIT) {
          // Plan B: el archivo viaja en el mismo pedido.
          const fd = new FormData();
          fd.set("file", file, original.name);
          if (hash) fd.set("hash", hash);
          if (force) fd.set("force", "1");
          out = await api<DocSummary | Pending>(`${base}/archivo`, { method: "POST", body: fd });
        } else {
          throw new ApiError("No se pudo subir el archivo. Revisá la conexión y tocá Reintentar.", 0);
        }
      }
      // 3) Documento largo: se lee por etapas; cada pedido sigue desde la última parte guardada.
      let rounds = 0;
      while ("pending" in (out as Pending) && (out as Pending).pending) {
        if (!alive.current.has(key)) return;
        const p = out as Pending;
        patch(key, { status: "reading", progress: { done: p.done, total: p.total } });
        if (++rounds > 30) throw new ApiError("La lectura por etapas no terminó. Tocá Reintentar para seguir desde donde quedó.", 0);
        if (p.path) {
          out = await api<DocSummary | Pending>(`${base}/archivo`, json({ ...meta, path: p.path }));
        } else {
          const fd = new FormData();
          fd.set("file", file, original.name);
          if (hash) fd.set("hash", hash);
          out = await api<DocSummary | Pending>(`${base}/archivo`, { method: "POST", body: fd });
        }
      }
      if (!alive.current.has(key)) return;
      const doc = out as DocSummary;
      patch(key, doc.failed || doc.kind === "unknown" ? { status: "error", doc, error: doc.failed ?? doc.warnings[0] ?? "No se pudo reconocer el contenido." } : { status: "done", doc, progress: undefined });
    } catch (e) {
      if (!alive.current.has(key)) return;
      if (e instanceof ApiError && e.session) setSessionLost(true);
      patch(key, { status: "error", error: e instanceof PrepareError || e instanceof ApiError ? e.message : "No se pudo leer el archivo. Tocá Reintentar." });
    } finally {
      s.running--;
      s.waiting.shift()?.();
    }
  }, [base, patch]);

  function add(list: FileList | null) {
    if (!list?.length) return;
    setNotice(null); setError(null);
    const incoming = Array.from(list);
    const known = new Set(items.map((i) => `${i.original.name}|${i.original.size}`));
    const fresh = incoming.filter((f) => !known.has(`${f.name}|${f.size}`));
    const room = MAX_FILES - items.length;
    const notes: string[] = [];
    if (fresh.length < incoming.length) notes.push("Algún archivo ya estaba en la lista y no se agregó de nuevo.");
    if (fresh.length > room) notes.push(`Se pueden cargar hasta ${MAX_FILES} archivos por vez: quedaron afuera ${fresh.length - room}.`);
    if (notes.length) setNotice(notes.join(" "));
    const next = fresh.slice(0, Math.max(0, room)).map((f) => ({ key: crypto.randomUUID(), original: f, name: f.name, ai: usesAi(f), status: "preparing" as Status, startedAt: Date.now() }));
    if (!next.length) return;
    next.forEach((i) => alive.current.add(i.key));
    setItems((cur) => [...cur, ...next]);
    next.forEach((i) => void run(i.key, i.original));
  }

  const retry = (i: Item, force = false) => { setError(null); patch(i.key, { status: "preparing", error: undefined, doc: undefined }); void run(i.key, i.original, force); };
  const remove = (key: string) => { alive.current.delete(key); setItems((cur) => cur.filter((i) => i.key !== key)); };
  const restart = () => { alive.current.clear(); setItems([]); setRes(null); setError(null); setNotice(null); };

  const pending = items.filter((i) => i.status !== "done" && i.status !== "error").length;
  const failedItems = items.filter((i) => i.status === "error");
  const doneIds = useMemo(() => items.filter((i) => i.status === "done" && i.doc).map((i) => i.doc!.id), [items]);
  const idsKey = doneIds.join(",");

  // Reloj para mostrar cuánto lleva cada lectura.
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pending]);

  // Cuando terminan de leerse todos, se combinan y se comparan con la cartera.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (pending || !idsKey) return;
    let stale = false;
    (async () => {
      setCombining(true); setError(null);
      try {
        const j = await api<Analysis>(`${base}/combinar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ documentIds: idsKey.split(",") }) });
        if (stale) return;
        setRes(j);
        setAsOf(j.batch.asOf ?? "");
        setSplits(Object.fromEntries((j.reconciliation.issues as Issue[]).filter((i) => i.kind === "split" || i.kind === "reverse_split").map((i) => [(i as { symbol: string }).symbol, true])));
        setCashGap(false);
      } catch (e) {
        if (stale) return;
        if (e instanceof ApiError && e.session) setSessionLost(true);
        setRes(null);
        setError((e as Error).message || "No se pudieron combinar los archivos.");
      } finally {
        if (!stale) setCombining(false);
      }
    })();
    return () => { stale = true; };
  }, [idsKey, pending, base, attempt]);

  async function save() {
    if (!res || saving) return;
    setSaving(true); setError(null);
    try {
      await api(`${base}/confirmar`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          documentIds: res.documents.map((d) => d.id),
          kinds: res.documents.map((d) => d.kind),
          batch: { ...res.batch, asOf: asOf || res.batch.asOf },
          history: res.history,
          decisions: { acceptSplits: Object.entries(splits).filter(([, v]) => v).map(([k]) => k), recordCashGap: cashGap },
        }),
      });
      // Una orden suelta se ve en Movimientos; un corte de la cartera, en el Resumen.
      router.push(orders ? `/carteras/${portfolioId}/movimientos` : `/carteras/${portfolioId}`);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.session) setSessionLost(true);
      setError((e as Error).message || "No se pudo guardar. Probá de nuevo.");
      setSaving(false);
    }
  }

  const ready = res && !pending && !combining && idsKey ? res : null;
  const b = ready?.batch;
  const issues = ready?.reconciliation.issues ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const needsDate = Boolean(b && b.holdings.length && !asOf);
  const futureDate = Boolean(asOf && asOf > today);
  const nothing = ready && !b?.holdings.length && !ready.reconciliation.newTransactions.length && !ready.history.length;
  const positions = b?.holdings.filter((h) => h.assetType !== "cash") ?? [];
  // Captura de una orden (pocos movimientos, sin tenencias): se muestra como orden y se guarda en Movimientos.
  const orders = ready && b && !b.holdings.length && !ready.history.length && b.transactions.length > 0 && b.transactions.length <= ORDER_MAX
    ? markNew(b.transactions, ready.reconciliation.newTransactions) : null;
  const trades = orders?.every((o) => o.t.type === "buy" || o.t.type === "sell") ?? false;
  const orderTitle = !orders ? "" : !trades ? (orders.length === 1 ? "Detectamos un movimiento" : `Detectamos ${orders.length} movimientos`)
    : orders.length > 1 ? `Detectamos ${orders.length} órdenes` : `Detectamos una orden de ${orders[0].t.type === "buy" ? "compra" : "venta"}`;
  const orderWord = trades ? (orders?.length === 1 ? "esta orden" : "estas órdenes") : orders?.length === 1 ? "este movimiento" : "estos movimientos";
  const orderSymbol = orders?.find((o) => o.t.symbol)?.t.symbol;
  const movementsHref = `/carteras/${portfolioId}/movimientos${orderSymbol ? `?ticker=${encodeURIComponent(orderSymbol)}` : ""}`;
  // Aviso si el valor cambia mucho respecto del último corte sin aportes o retiros que lo expliquen.
  const flows = ready?.reconciliation.newTransactions.filter((t) => t.type === "deposit" || t.type === "withdrawal").reduce((s, t) => s + (t.amount ?? 0), 0) ?? 0;
  const jump = ready?.total != null && ready.previous && ready.previous.total > 0 ? (ready.total - flows) / ready.previous.total - 1 : null;
  // Archivos de cuentas distintas en la misma carga: no se puede confirmar hasta resolverlo.
  // Cosas que piden una decisión: cada una suma al veredicto de arriba.
  const actionFiles = ready ? ready.documents.filter((d) => d.warnings.some(needsAction)).length : 0;
  const attention = (failedItems.length ? 1 : 0) + (ready?.otherPortfolio ? 1 : 0) + issues.length + actionFiles
    + (jump != null && Math.abs(jump) > 0.4 && ready?.previous ? 1 : 0) + (needsDate ? 1 : 0);
  const verdictSummary = !b ? "" : [
    ready?.total != null ? `${money(ready.total, currency)}${b.asOf ? ` al ${date(b.asOf)}` : ""}` : null,
    positions.length ? `${positions.length} posicion${positions.length === 1 ? "" : "es"}` : null,
    ready?.reconciliation.newTransactions.length ? (ready.reconciliation.newTransactions.length === 1 ? "1 movimiento nuevo" : `${ready.reconciliation.newTransactions.length} movimientos nuevos`) : null,
  ].filter(Boolean).join(" · ") || "Sin cambios en la cartera";
  const accounts = ready?.accounts ?? [];
  const mixed = accounts.length > 1 && sameAccount !== idsKey;
  const keepOnly = (ids: string[]) => items.filter((i) => i.doc && !ids.includes(i.doc.id) && accounts.some((g) => g.documentIds.includes(i.doc!.id))).forEach((i) => remove(i.key));
  const step = ready ? 2 : 1;
  const secs = (i: Item) => Math.max(0, Math.round((now - i.startedAt) / 1000));

  return (
    <>
      <ol className="steps">
        <li className={step >= 1 ? "on" : ""}>1. Subir</li>
        <li className={step >= 2 ? "on" : ""}>2. Revisar</li>
        <li>3. Confirmar</li>
      </ol>

      {sessionLost && (
        <div className="error stack-sm" role="alert">
          <span>Tu sesión venció. Ingresá de nuevo y volvé a elegir los archivos: los que ya se leyeron cargan al instante.</span>
          <button type="button" className="btn" onClick={goToLogin}>Ingresar de nuevo</button>
        </div>
      )}

      <label className={`dropzone${drag ? " drag" : ""}${items.length ? " compact" : ""}`} htmlFor="archivos" aria-disabled={saving}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (!saving) add(e.dataTransfer.files); }}>
        <span style={{ color: "var(--accent)" }}><Upload size={items.length ? 22 : 30} /></span>
        {items.length ? <span className="strong small">Agregar más archivos</span> : (
          <>
            <span className="strong">Subí lo que te da tu broker o banco</span>
            <span className="small muted" style={{ lineHeight: 1.45 }}>
              Excel o CSV{aiEnabled ? ", PDF, o una foto o captura del resumen" : ""}. Elegí todos juntos: la app detecta qué es cada uno y empieza a leerlos enseguida.
            </span>
            {aiEnabled && <span className="xs muted" style={{ lineHeight: 1.45 }}>¿Compraste o vendiste algo? Subí también la captura de la orden: se suma a tus movimientos.</span>}
          </>
        )}
        <input id="archivos" type="file" multiple hidden disabled={saving} accept={aiEnabled ? ACCEPT_AI : ACCEPT}
          onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      </label>
      {!aiEnabled && <p className="xs muted" style={{ margin: 0 }}>La lectura de PDF e imágenes se activa cuando se configura la clave de IA.</p>}
      {notice && <div className="notice small" role="status">{notice}</div>}

      {items.length > 0 && (
        <div className="stack-sm" style={{ gap: 8 }} aria-live="polite">
          {items.map((i) => {
            const d = i.doc;
            const working = i.status !== "done" && i.status !== "error";
            return (
              <div key={i.key} className="card file-row" style={{ padding: 12, alignItems: "flex-start" }}>
                <span className="file-badge">{i.name.split(".").pop()?.toUpperCase().slice(0, 4)}</span>
                <div className="stack-sm" style={{ flex: 1, gap: 3, minWidth: 0 }}>
                  <span className="small strong ellipsis">{i.name}</span>
                  {working && (
                    <span className="xs muted">
                      {i.status === "preparing" ? "Preparando…" : i.status === "uploading" ? "Subiendo…"
                        : i.progress ? `Documento largo: leyendo por etapas, ${i.progress.done} de ${i.progress.total} partes listas… ${secs(i)} s`
                        : i.ai ? `Leyendo con IA… ${secs(i)} s${secs(i) > 8 ? " (puede tardar hasta un minuto)" : ""}` : `Leyendo… ${secs(i) > 3 ? `${secs(i)} s` : ""}`}
                    </span>
                  )}
                  {i.status === "done" && d && (
                    <span className="xs muted">
                      {DOCUMENT_KIND_LABEL[d.kind]}{d.asOf ? ` al ${date(d.asOf)}` : ""} · {[d.holdings ? `${d.holdings} posiciones` : null, d.transactions ? `${d.transactions} movimientos` : null].filter(Boolean).join(" · ") || "sin datos nuevos"}
                      {d.method === "ai" ? " · leído con IA" : ""}{d.cached ? " · ya leído antes" : ""}
                    </span>
                  )}
                  {i.status === "error" && <span className="xs" style={{ color: "var(--neg)", whiteSpace: "normal", lineHeight: 1.45 }}>{i.error}</span>}
                  {i.status === "done" && d && <Warnings list={(ready?.documents.find((x) => x.id === d.id) ?? d).warnings} />}
                  <div style={{ display: "flex", gap: 14 }}>
                    {i.status === "error" && !sessionLost && <button type="button" className="link-btn" style={{ padding: 0 }} onClick={() => retry(i)}>Reintentar</button>}
                    {i.status === "done" && d?.method === "ai" && !saving && <button type="button" className="link-btn" style={{ padding: 0, color: "var(--muted)" }} onClick={() => retry(i, true)}>Leer de nuevo</button>}
                    {!saving && <button type="button" className="link-btn" style={{ padding: 0, color: "var(--muted)" }} onClick={() => remove(i.key)}>Quitar</button>}
                  </div>
                </div>
                <span style={{ flex: "none", color: i.status === "error" ? "var(--neg)" : "var(--pos)" }}>
                  {working ? <span className="spinner" aria-label="Leyendo" /> : i.status === "error" ? <Alert size={20} /> : <Check size={20} />}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {items.length > 0 && pending > 0 && <p className="xs muted" style={{ margin: 0, textAlign: "center" }}>Leyendo {pending} archivo{pending === 1 ? "" : "s"}… Podés seguir agregando.</p>}
      {!pending && combining && <div className="card small muted" style={{ display: "flex", gap: 10, alignItems: "center" }}><span className="spinner" aria-hidden="true" /> Comparando con lo que ya hay en tu cartera…</div>}
      {!pending && !combining && items.length > 0 && !doneIds.length && (
        <div className="error">Ningún archivo se pudo leer. Mirá el motivo en cada uno, o probá con el reporte de tenencias o de movimientos tal como lo descarga tu broker.</div>
      )}
      {!ready && !pending && !combining && error && doneIds.length > 0 && (
        <div className="error stack-sm"><span>{error}</span>{!sessionLost && <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>}</div>
      )}

      {ready && b && (
        <>
          {failedItems.length > 0 && (
            <div className="notice small">{failedItems.length === 1 ? "Un archivo no se pudo leer" : `${failedItems.length} archivos no se pudieron leer`}: podés confirmar con el resto o reintentarlo arriba.</div>
          )}

          {mixed && (
            <section className="error stack" role="alert" style={{ gap: 12 }}>
              <div style={{ display: "flex", gap: 10 }}>
                <span style={{ flex: "none" }}><Alert size={20} /></span>
                <span><b>Estos archivos parecen de cuentas distintas.</b> No tienen ningún activo en común, así que juntarlos daría una cartera que no existe. Elegí cuáles son de esta cartera.</span>
              </div>
              {accounts.map((g, k) => (
                <div key={k} className="card stack-sm" style={{ gap: 8, padding: 12, color: "var(--ink)" }}>
                  <span className="small strong" style={{ whiteSpace: "normal" }}>{g.files.join(" + ")}</span>
                  <span className="xs muted" style={{ whiteSpace: "normal", lineHeight: 1.45 }}>
                    {[g.platform, g.asOf ? `al ${date(g.asOf)}` : null].filter(Boolean).join(" · ")}{g.platform || g.asOf ? " · " : ""}{g.symbols.join(", ")}{g.symbols.length >= 6 ? "…" : ""}
                  </span>
                  <button type="button" className="btn" style={{ height: 44 }} onClick={() => keepOnly(g.documentIds)}>Usar solo {g.files.length === 1 ? "este archivo" : "estos archivos"}</button>
                </div>
              ))}
              <button type="button" className="link-btn" style={{ alignSelf: "center", padding: 0 }} onClick={() => setSameAccount(idsKey)}>Son de la misma cuenta: seguir con todos</button>
            </section>
          )}

          {!mixed && ready.otherPortfolio && (
            <section className="notice" style={{ display: "flex", gap: 10 }}>
              <span style={{ color: "var(--warn-text)", flex: "none" }}><Alert size={20} /></span>
              <span><b>¿Estos archivos son de esta cartera?</b> Ningún activo coincide con lo que ya tenía cargado. Si son de otra cuenta, no confirmes: cargalos en su propia cartera.</span>
            </section>
          )}

          {!mixed && orders && (
            <section className="card stack">
              <div className="stack-sm">
                <h2 className="h2">{orderTitle}</h2>
                <span className="xs muted" style={{ lineHeight: 1.45 }}>No trae tenencias, así que no es un corte de la cartera: se guarda en <b>Movimientos</b> y la posición se actualiza sola.</span>
              </div>
              <div className="stack-sm" style={{ gap: 0 }}>
                {orders.map(({ t, isNew }, k) => (
                  <div key={k} className="order-row">
                    <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
                      <span className="strong ellipsis">{TX_TYPE_LABEL[t.type]}{t.symbol ? ` · ${t.symbol}` : ""}</span>
                      <span className="xs muted ellipsis">
                        {date(t.date)}{t.quantity != null && t.price != null ? ` · ${qty(Math.abs(t.quantity))} × ${price(t.price, currency)}` : t.description ? ` · ${t.description}` : ""}
                      </span>
                    </div>
                    <div className="stack-sm" style={{ gap: 4, alignItems: "flex-end", flex: "none" }}>
                      <span className="num strong">{money(t.amount, currency, 2)}</span>
                      <span className={`pill${isNew ? " up" : ""}`}>{isNew ? "Nueva" : "Ya cargada"}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {!mixed && <>
          {!nothing && <Verdict count={attention} summary={verdictSummary} ai={ready?.documents.some((d) => d.method === "ai" && !d.failed) ?? false} />}
          {!orders && <section className="card stack">
            <h2 className="h2">Lo que encontramos</h2>
            <div className="stack-sm small" style={{ gap: 0 }}>
              <Line k="Plataforma" v={b.platform ?? "No identificada"} />
              <div className="row" style={{ padding: "9px 0", borderBottom: "1px solid var(--line-soft)", alignItems: "center" }}>
                <label htmlFor="asof" className="muted">Fecha del corte</label>
                {b.holdings.length ? <input id="asof" type="date" className="input" style={{ width: "auto", height: 38 }} max={today} value={asOf} onChange={(e) => setAsOf(e.target.value)} /> : <span className="strong">Sin tenencias</span>}
              </div>
              {ready.total != null && <Line k={ready.projected ? `Valor al corte` : "Valor total"} v={money(ready.total, currency)} />}
              {ready.projected && <Line k={`Valor al ${date(ready.projected.asOf)}, con los movimientos`} v={money(ready.projected.total, currency)} />}
              {positions.length > 0 && <Line k="Posiciones" v={`${positions.length}`} />}
              {b.cash != null && <Line k="Liquidez" v={money(b.cash, currency)} />}
              <Line k="Movimientos nuevos" v={ready.reconciliation.newTransactions.length ? `${ready.reconciliation.newTransactions.length}` : "Ninguno"} />
              {ready.reconciliation.duplicates > 0 && <Line k="Ya cargados antes" v={`${ready.reconciliation.duplicates} (se ignoran)`} />}
              {ready.history.length > 0 && <Line k="Cortes históricos" v={`${ready.history.length}`} />}
            </div>
          </section>}

          {(ready.notes ?? []).length > 0 && (
            <details className="card app-notes">
              <summary className="small"><b>Ajustes que hizo la app</b> <span className="muted">({ready.notes!.length}) · no hace falta hacer nada</span></summary>
              <ul className="small">{ready.notes!.map((n, k) => <li key={k}>{n}</li>)}</ul>
            </details>
          )}

          {jump != null && Math.abs(jump) > 0.4 && ready.previous && (
            <section className="notice" style={{ display: "flex", gap: 10 }}>
              <span style={{ color: "var(--warn-text)", flex: "none" }}><Alert size={20} /></span>
              <span>El valor pasa de {money(ready.previous.total, currency)} (corte del {date(ready.previous.asOf)}) a {money(ready.total, currency)} ({pct(jump)}). Si no hubo un movimiento grande, revisá que los archivos sean de esta cartera antes de confirmar.</span>
            </section>
          )}

          {issues.map((i, k) => (
            <section key={k} className="notice stack-sm" style={{ gap: 10 }}>
              <div style={{ display: "flex", gap: 10 }}><span style={{ color: "var(--warn-text)", flex: "none" }}><Alert size={20} /></span><span>{describeIssue(i, qty, (n) => money(n, currency))}</span></div>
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

          {positions.length > 0 && (
            <details className="card">
              <summary className="small strong" style={{ cursor: "pointer" }}>Ver posiciones ({positions.length})</summary>
              <div className="stack-sm" style={{ marginTop: 10, gap: 0 }}>
                {[...positions].sort((x, y) => (y.marketValue ?? 0) - (x.marketValue ?? 0)).map((h) => (
                  <div key={h.symbol} className="row xs" style={{ padding: "6px 0", borderBottom: "1px solid var(--line-soft)" }}>
                    <span className="ellipsis"><b>{h.symbol}</b> <span className="muted">{qty(h.quantity)}{h.price != null ? ` × ${price(h.price, currency)}` : ""}</span></span>
                    <span className="num strong" style={{ flex: "none" }}>{h.marketValue != null ? money(h.marketValue, currency) : h.price != null ? money(h.price * h.quantity, currency) : "sin precio"}</span>
                  </div>
                ))}
              </div>
            </details>
          )}

          {!orders && ready.reconciliation.newTransactions.length > 0 && (
            <details className="card">
              <summary className="small strong" style={{ cursor: "pointer" }}>Ver movimientos nuevos ({ready.reconciliation.newTransactions.length})</summary>
              <div className="stack-sm" style={{ marginTop: 10 }}>
                {ready.reconciliation.newTransactions.slice(0, 300).map((t, k) => (
                  <div key={k} className="row xs"><span className="ellipsis">{date(t.date)} · {t.symbol ?? ""} {t.description ?? TX_TYPE_LABEL[t.type]}</span><span className="num" style={{ flex: "none" }}>{money(t.amount, currency, 2)}</span></div>
                ))}
              </div>
            </details>
          )}

          {error && <div className="error" role="alert">{error}</div>}
          {nothing && orders ? (
            <div className="notice stack-sm" style={{ gap: 10 }}>
              <span><b>Ya tenías cargad{trades ? "a" : "o"}{orders.length === 1 ? "" : "s"} {orderWord}.</b> Está en Movimientos, así que no hay nada nuevo para guardar.</span>
              <Link href={movementsHref} className="btn" style={{ height: 44 }}>Ver en Movimientos</Link>
            </div>
          ) : nothing ? (
            <div className="error">No hay nada nuevo para guardar en estos archivos: todo esto ya estaba cargado.</div>
          ) : (
            <button className="btn primary block" disabled={saving || needsDate || futureDate || sessionLost} onClick={save}>
              {saving ? <><span className="spinner" aria-hidden="true" /> Guardando…</> : orders ? "Guardar en Movimientos" : "Confirmar y actualizar cartera"}
            </button>
          )}
          {orders && <span className="xs muted" style={{ textAlign: "center", lineHeight: 1.45 }}>Las órdenes también se cargan desde Movimientos, con el botón “Cargar orden”.</span>}
          {needsDate && <span className="xs" style={{ textAlign: "center", color: "var(--neg)" }}>Indicá la fecha del corte (el día al que corresponden las tenencias) para poder guardarlo.</span>}
          {futureDate && <span className="xs" style={{ textAlign: "center", color: "var(--neg)" }}>La fecha del corte no puede ser futura.</span>}
          {b.holdings.length > 0 && asOf && !futureDate && <span className="xs muted" style={{ textAlign: "center" }}>Se guarda como corte del {date(asOf)}. Si algo falla, no se cambia nada.</span>}
          </>}
        </>
      )}
      {items.length > 0 && !saving && <button type="button" className="link-btn" style={{ alignSelf: "center" }} onClick={restart}>Empezar de nuevo</button>}
    </>
  );
}

/** Avisos de un archivo que piden algo al usuario. El resto son notas de cómo se leyó: van grises y plegadas. */
const NEEDS_ACTION = /^Revis[aá]:|sin tipo reconocido|con dudas|indic[aá]la|no se encontr[oó] la fecha/i;
export const needsAction = (w: string) => NEEDS_ACTION.test(w);

function Warnings({ list }: { list: string[] }) {
  const action = list.filter(needsAction);
  const info = list.filter((w) => !needsAction(w));
  if (!list.length) return null;
  return (
    <>
      {action.map((w, j) => <span key={j} className="xs" style={{ color: "var(--warn-text)", whiteSpace: "normal", lineHeight: 1.45 }}>{w}</span>)}
      {info.length > 0 && (
        <details className="xs muted file-notes">
          <summary>{info.length === 1 ? "1 nota de la lectura" : `${info.length} notas de la lectura`}</summary>
          <ul>{info.map((w, j) => <li key={j}>{w}</li>)}</ul>
        </details>
      )}
    </>
  );
}

/**
 * Veredicto de la revisión, arriba de todo: si está todo bien, lo dice en una línea; si no,
 * cuántas cosas hay que mirar. Los ajustes que la app hizo sola no cuentan: son informativos.
 */
function Verdict({ count, summary, ai }: { count: number; summary: string; ai: boolean }) {
  if (count === 0) {
    return (
      <section className="verdict ok" role="status">
        <span className="verdict-icon" aria-hidden="true"><Check size={20} /></span>
        <span className="stack-sm" style={{ gap: 2 }}>
          <b>{ai ? "Cierra, pero se leyó con IA" : "Todo cierra"}</b>
          <span className="small">{summary}. {ai ? "Compará algunas cifras con tu reporte (total, cantidades, aportes) antes de confirmar." : "Podés confirmar."}</span>
        </span>
      </section>
    );
  }
  return (
    <section className="verdict warn" role="status">
      <span className="verdict-icon" aria-hidden="true"><Alert size={20} /></span>
      <span className="stack-sm" style={{ gap: 2 }}><b>Revisá {count === 1 ? "1 cosa" : `${count} cosas`} antes de confirmar</b><span className="small">{summary}. Lo que hay que mirar está abajo, en amarillo.</span></span>
    </section>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return <div className="row" style={{ padding: "9px 0", borderBottom: "1px solid var(--line-soft)" }}><span className="muted">{k}</span><span className="strong">{v}</span></div>;
}
