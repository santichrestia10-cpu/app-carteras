"use client";
/**
 * Modo privado: oculta los montos de dinero en toda la app (los porcentajes
 * quedan a la vista). Se recuerda en este dispositivo.
 */
import { useEffect, useSyncExternalStore } from "react";

const KEY = "carteras:privado";
const EVENT = "carteras:privado";
// "US$ 1.234", "−US$ 12,50", "$ 2.319.464", "ARS 1.064.667,17"
const MONEY = /((?:US\$|U\$S|ARS|USD|EUR|\$)\s?)\d[\d.,]*/g;

function isOn(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

// Texto original de cada nodo tapado, para volver a mostrarlo al instante.
const originals = new Map<Text, { original: string; masked: string }>();

function maskNode(n: Node) {
  if (n.nodeType === Node.TEXT_NODE) {
    const t = n.nodeValue ?? "";
    if (/\d/.test(t) && MONEY.test(t)) {
      MONEY.lastIndex = 0;
      const masked = t.replace(MONEY, "$1•••");
      if (masked !== t) { originals.set(n as Text, { original: t, masked }); n.nodeValue = masked; }
    }
    MONEY.lastIndex = 0;
    return;
  }
  n.childNodes.forEach(maskNode);
}

/** Va en el layout: aplica el modo privado en todas las pantallas. */
export function PrivacyMask() {
  useEffect(() => {
    let observer: MutationObserver | null = null;
    const apply = () => {
      observer?.disconnect();
      if (!isOn()) {
        // Se restaura cada texto tapado (salvo que la pantalla ya lo haya cambiado).
        originals.forEach((o, node) => { if (node.isConnected && node.nodeValue === o.masked) node.nodeValue = o.original; });
        originals.clear();
        return;
      }
      maskNode(document.body);
      observer = new MutationObserver((muts) => muts.forEach((m) => {
        if (m.type === "characterData") maskNode(m.target);
        m.addedNodes.forEach(maskNode);
      }));
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    };
    apply();
    window.addEventListener(EVENT, apply);
    return () => { observer?.disconnect(); window.removeEventListener(EVENT, apply); };
  }, []);
  return null;
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

export function PrivacyToggle() {
  const on = useSyncExternalStore(subscribe, isOn, () => false);
  const toggle = () => {
    const next = !on;
    try { localStorage.setItem(KEY, next ? "1" : "0"); } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new Event(EVENT));
  };
  return (
    <button type="button" className="icon-btn ghost" style={{ marginLeft: 0 }} onClick={toggle}
      aria-pressed={on} aria-label={on ? "Mostrar montos" : "Ocultar montos"} title={on ? "Mostrar montos" : "Ocultar montos"}>
      <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
        {on && <path d="M4 4l16 16" />}
      </svg>
    </button>
  );
}
