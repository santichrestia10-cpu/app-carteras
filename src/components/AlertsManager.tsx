"use client";
import { useEffect, useState, useTransition } from "react";
import { checkAlertsNow, createAlert, deleteAlert, markEventsRead, setAlertActive } from "@/app/actions";
import { describeAlert, type AlertKind } from "@/lib/alerts";
import { date, pct, price } from "@/lib/format";

type Pos = { symbol: string; price: number | null; live: boolean; changePct: number | null };
type Alert = { id: string; kind: AlertKind; symbol: string | null; threshold: number; active: boolean; triggered_at: string | null };
type Event = { id: string; title: string; body: string; created_at: string; read_at: string | null };

const ALL = "__cartera__";
const when = (iso: string) => new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export default function AlertsManager({ portfolioId, currency, positions, alerts, events, portfolioDayPct }: {
  portfolioId: string; currency: string; positions: Pos[]; alerts: Alert[]; events: Event[]; portfolioDayPct: number | null;
}) {
  useEffect(() => { if (events.some((e) => !e.read_at)) markEventsRead(portfolioId); }, [events, portfolioId]);
  return (
    <>
      <Notifications />
      <NewAlert portfolioId={portfolioId} currency={currency} positions={positions} portfolioDayPct={portfolioDayPct} />
      <AlertList portfolioId={portfolioId} currency={currency} alerts={alerts} positions={positions} />
      {events.length > 0 && (
        <section className="card stack-sm">
          <h2 className="h2">Últimos avisos</h2>
          {events.map((e) => (
            <div key={e.id} className="stack-sm" style={{ gap: 2, padding: "8px 0", borderTop: "1px solid var(--line-soft)" }}>
              <div className="row small"><b>{e.title}</b><span className="xs muted" style={{ flex: "none" }}>{when(e.created_at)}</span></div>
              <span className="xs muted">{e.body}</span>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

// ---------- Notificaciones en este dispositivo ----------

type PushState = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";

function urlB64(key: string) {
  const pad = "=".repeat((4 - (key.length % 4)) % 4);
  const raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function Notifications() {
  const [state, setState] = useState<PushState>("loading");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) { setState(ios && !standalone ? "ios-install" : "unsupported"); return; }
      if (Notification.permission === "denied") { setState("denied"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  const enable = () => start(async () => {
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setState("denied"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const { publicKey } = await (await fetch("/api/push")).json();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(publicKey) });
      const r = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON() }) });
      if (!r.ok) throw new Error((await r.json()).error);
      setState("on");
      setMsg("Listo: las alertas te van a llegar a este dispositivo.");
    } catch (e) {
      setMsg((e as Error).message || "No se pudieron activar.");
    }
  });

  const test = () => start(async () => {
    const r = await (await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ test: true }) })).json();
    setMsg(r.sent ? "Te mandamos una notificación de prueba." : "No se pudo mandar la prueba.");
  });

  const disable = () => start(async () => {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    }
    setState("off");
    setMsg(null);
  });

  return (
    <section className="card stack-sm">
      <div className="row" style={{ alignItems: "center" }}>
        <div className="stack-sm" style={{ gap: 2 }}>
          <b className="small">Avisos en este dispositivo</b>
          <span className="xs muted">
            {state === "on" && "Activados ✅"}
            {state === "off" && "Desactivados"}
            {state === "loading" && "Revisando…"}
            {state === "denied" && "Bloqueados en el navegador"}
            {state === "unsupported" && "Este navegador no permite notificaciones"}
            {state === "ios-install" && "En iPhone, primero agregá la app a la pantalla de inicio"}
          </span>
        </div>
        {state === "off" && <button type="button" className="btn primary" style={{ height: 40 }} disabled={busy} onClick={enable}>Activar</button>}
        {state === "on" && <button type="button" className="btn" style={{ height: 40 }} disabled={busy} onClick={test}>Probar</button>}
      </div>
      {state === "ios-install" && <span className="xs muted" style={{ lineHeight: 1.5 }}>En Safari tocá <b>Compartir</b> → <b>Agregar a inicio</b>. Abrí la app desde ese ícono y volvé a esta pantalla para activar los avisos.</span>}
      {state === "denied" && <span className="xs muted">Habilitá las notificaciones para esta app en la configuración del celular o del navegador.</span>}
      {state === "on" && <button type="button" className="link-btn" style={{ alignSelf: "flex-start", padding: 0, color: "var(--muted)" }} onClick={disable}>Desactivar en este dispositivo</button>}
      {msg && <span className="xs" style={{ color: "var(--accent)" }}>{msg}</span>}
      <span className="xs muted">Las alertas se revisan solas cada 15 minutos, de lunes a viernes de 10 a 19 h.</span>
    </section>
  );
}

// ---------- Nueva alerta ----------

function NewAlert({ portfolioId, currency, positions, portfolioDayPct }: { portfolioId: string; currency: string; positions: Pos[]; portfolioDayPct: number | null }) {
  const [target, setTarget] = useState(positions[0]?.symbol ?? ALL);
  const [kind, setKind] = useState<AlertKind>(positions.length ? "price_below" : "day_move");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pos = positions.find((p) => p.symbol === target);
  const isAll = target === ALL;
  const k: AlertKind = isAll ? "day_move" : kind;
  const isPct = k === "day_move";
  const cur = pos?.price ?? null;
  const suggestions: { l: string; v: number }[] = isPct
    ? [{ l: "2%", v: 2 }, { l: "3%", v: 3 }, { l: "5%", v: 5 }, { l: "10%", v: 10 }]
    : cur != null
      ? (k === "price_below" ? [5, 10, 20] : [5, 10, 20]).map((p) => ({ l: `${k === "price_below" ? "−" : "+"}${p}%`, v: Math.round(cur * (k === "price_below" ? 1 - p / 100 : 1 + p / 100) * 100) / 100 }))
      : [];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null); setDone(null);
    start(async () => {
      const r = await createAlert(portfolioId, { kind: k, symbol: isAll ? undefined : target, threshold: value });
      if (r?.error) { setError(r.error); return; }
      setDone(describeAlert({ kind: k, symbol: isAll ? null : target, threshold: Number(value.replace(/\./g, "").replace(",", ".")) }, currency));
      setValue("");
    });
  };

  return (
    <form className="card stack" onSubmit={submit}>
      <h2 className="h2">Nueva alerta</h2>
      <div className="field"><label htmlFor="a-target">Avisame cuando</label>
        <select id="a-target" className="select" value={target} onChange={(e) => { setTarget(e.target.value); setValue(""); }}>
          {positions.map((p) => <option key={p.symbol} value={p.symbol}>{p.symbol}</option>)}
          <option value={ALL}>Toda la cartera</option>
        </select>
      </div>
      {!isAll && (
        <div className="chips" role="group" aria-label="Condición">
          {(["price_below", "price_above", "day_move"] as const).map((x) => (
            <button key={x} type="button" className="chip" aria-pressed={kind === x} onClick={() => { setKind(x); setValue(""); }}>
              {x === "price_below" ? "Baja a" : x === "price_above" ? "Sube a" : "Se mueve en el día"}
            </button>
          ))}
        </div>
      )}
      <div className="field">
        <label htmlFor="a-value">{isPct ? "Más de (en %, para arriba o para abajo)" : `Precio (${currency})`}</label>
        <div style={{ position: "relative" }}>
          <input id="a-value" className="input" inputMode="decimal" required value={value} onChange={(e) => setValue(e.target.value)}
            placeholder={isPct ? "Ej. 5" : cur != null ? `Ej. ${price(cur, currency).replace(/^[^\d]+/, "")}` : "Ej. 100"} style={{ paddingRight: 44 }} />
          <span className="muted small" style={{ position: "absolute", right: 14, top: 14 }}>{isPct ? "%" : currency === "USD" ? "US$" : currency}</span>
        </div>
        <span className="xs muted">
          {isAll ? `Hoy la cartera ${portfolioDayPct != null ? `va ${pct(portfolioDayPct)}` : "no tiene variación en vivo"}.`
            : isPct ? `Hoy ${target} ${pos?.changePct != null ? `va ${pct(pos.changePct)}` : "no tiene variación en vivo"}.`
            : `Precio actual de ${target}: ${price(cur, currency)}${pos && !pos.live ? " (del documento: sin precio en vivo no se puede avisar)" : ""}.`}
        </span>
      </div>
      {suggestions.length > 0 && (
        <div className="chips" aria-label="Valores sugeridos">
          {suggestions.map((s) => <button key={s.l} type="button" className="chip" style={{ height: 30 }} onClick={() => setValue(String(s.v).replace(".", ","))}>{s.l}{!isPct ? ` · ${price(s.v, currency)}` : ""}</button>)}
        </div>
      )}
      {error && <div className="error">{error}</div>}
      {done && <div className="xs" style={{ color: "var(--pos)" }}>✅ Creada: {done}.</div>}
      <button className="btn primary" disabled={pending || !value}>{pending ? "Creando…" : "Crear alerta"}</button>
    </form>
  );
}

// ---------- Lista ----------

function AlertList({ portfolioId, currency, alerts, positions }: { portfolioId: string; currency: string; alerts: Alert[]; positions: Pos[] }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  if (!alerts.length) return <div className="card empty small">Todavía no tenés alertas. Creá la primera arriba.</div>;
  return (
    <section className="card stack-sm" style={{ opacity: pending ? 0.6 : 1 }}>
      <div className="row" style={{ alignItems: "center" }}>
        <h2 className="h2">Mis alertas</h2>
        <button type="button" className="link-btn" onClick={() => start(async () => { const r = await checkAlertsNow(portfolioId); setNote(r.error ?? (r.fired ? `Se cumplieron ${r.fired}.` : "Ninguna se cumple ahora.")); })}>Revisar ahora</button>
      </div>
      {note && <span className="xs" style={{ color: "var(--accent)" }}>{note}</span>}
      {alerts.map((a) => {
        const pos = a.symbol ? positions.find((p) => p.symbol === a.symbol) : null;
        const status = a.active
          ? a.kind === "day_move" && a.triggered_at ? `Activa · último aviso ${date(a.triggered_at.slice(0, 10), false)}` : "Activa"
          : a.triggered_at ? `Se cumplió el ${date(a.triggered_at.slice(0, 10), false)}` : "Pausada";
        return (
          <div key={a.id} className="stack-sm" style={{ gap: 4, padding: "10px 0", borderTop: "1px solid var(--line-soft)" }}>
            <div className="row small" style={{ alignItems: "center" }}>
              <b style={{ opacity: a.active ? 1 : 0.55 }}>{describeAlert(a, currency)}</b>
              <span className={`pill ${a.active ? "up" : ""}`}>{a.active ? "Activa" : a.triggered_at ? "Cumplida" : "Pausada"}</span>
            </div>
            <div className="row xs muted">
              <span>{status}{pos?.price != null && a.kind !== "day_move" ? ` · hoy ${price(pos.price, currency)}` : ""}</span>
              <span style={{ display: "flex", gap: 14, flex: "none" }}>
                <button type="button" className="link-btn" style={{ padding: 0 }} onClick={() => start(() => setAlertActive(portfolioId, a.id, !a.active))}>{a.active ? "Pausar" : "Reactivar"}</button>
                <button type="button" className="link-btn" style={{ padding: 0, color: "var(--neg)" }} onClick={() => { if (window.confirm("¿Borrar esta alerta?")) start(() => deleteAlert(portfolioId, a.id)); }}>Borrar</button>
              </span>
            </div>
          </div>
        );
      })}
    </section>
  );
}
