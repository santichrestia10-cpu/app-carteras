"use client";
import { useEffect, useState, useTransition } from "react";

type PushState = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";

function urlB64(key: string) {
  const pad = "=".repeat((4 - (key.length % 4)) % 4);
  const raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/**
 * Avisos (notificaciones push) en este dispositivo: activar, probar y desactivar.
 * Se usa en Alertas y en el reporte mensual; `bare` lo dibuja sin tarjeta, para meterlo dentro de otra.
 */
export default function PushToggle({ note, bare = false, onMessage = "Listo: los avisos te van a llegar a este dispositivo." }: { note?: string; bare?: boolean; onMessage?: string }) {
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
      setMsg(onMessage);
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
    <section className={bare ? "stack-sm push-bare" : "card stack-sm"}>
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
      {note && <span className="xs muted">{note}</span>}
    </section>
  );
}
