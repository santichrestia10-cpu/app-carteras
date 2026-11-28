"use client";
import { useEffect, useRef, useState } from "react";

export interface Segment {
  key: string;
  /** Qué representa el tramo (ej. "Acciones", o el nombre de una cartera). */
  label: string;
  /** Parte del total, de 0 a 1. */
  weight: number;
  color: string;
  /** Dato corto que acompaña al nombre (ej. el monto). */
  detail?: string;
}

const pct = (w: number) => `${(w * 100).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/**
 * Barra de composición. Al tocar un tramo (en el celular o con el mouse) muestra
 * debajo qué es, cuánto pesa y cuánto vale; al tocar de nuevo o afuera, se cierra.
 * La zona que responde al toque es más alta que la barra, para acertarle con el dedo.
 */
export default function SegBar({ segments, thin = false, track, label = "Composición" }: { segments: Segment[]; thin?: boolean; track?: string; label?: string }) {
  const [sel, setSel] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const shown = segments.filter((s) => s.weight > 0);
  const total = shown.reduce((s, x) => s + x.weight, 0) || 1;
  const current = shown.find((s) => s.key === sel) ?? null;

  useEffect(() => {
    if (!sel) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setSel(null); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [sel]);

  function pick(e: React.MouseEvent<HTMLDivElement>) {
    // La barra suele estar dentro de una tarjeta que es un link: el toque no debe abrirla.
    e.preventDefault();
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    const x = box.width ? Math.min(Math.max((e.clientX - box.left) / box.width, 0), 0.9999) : 0;
    let acc = 0;
    const hit = shown.find((s) => (acc += s.weight / total) > x) ?? shown.at(-1);
    setSel(hit && hit.key !== sel ? hit.key : null);
  }

  if (!shown.length) return null;
  return (
    <div ref={ref} className="segbar">
      <div className="segbar-hit" role="button" tabIndex={0} onClick={pick}
        aria-label={`${label}: ${shown.map((s) => `${s.label} ${pct(s.weight / total)}`).join(", ")}. Tocá un tramo para ver el detalle.`}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); const i = shown.findIndex((s) => s.key === sel); setSel(i + 1 < shown.length ? shown[i + 1].key : null); } }}>
        <div className={`bar${thin ? " thin" : ""}`} style={track ? { background: track } : undefined}>
          {shown.map((s) => <div key={s.key} title={`${s.label} · ${pct(s.weight / total)}`} style={{ width: `${(s.weight / total) * 100}%`, background: s.color, opacity: current && current.key !== s.key ? 0.35 : 1 }} />)}
        </div>
      </div>
      {current && (
        <div className="seg-cap" role="status">
          <i className="dot" style={{ background: current.color }} />
          <b>{current.label}</b>
          <span>{pct(current.weight / total)}{current.detail ? ` · ${current.detail}` : ""}</span>
        </div>
      )}
    </div>
  );
}
