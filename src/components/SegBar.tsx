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
 * Barra de composición. Al tocar un tramo (o al pasar el mouse) muestra al instante
 * una etiqueta con qué es, cuánto pesa y cuánto vale. Tocarlo la deja fija; tocarlo
 * de nuevo o afuera la cierra. La zona que responde es más alta que la barra, para
 * acertarle con el dedo.
 */
export default function SegBar({ segments, thin = false, track, label = "Composición" }: { segments: Segment[]; thin?: boolean; track?: string; label?: string }) {
  const [sel, setSel] = useState<{ key: string; pinned: boolean } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const shown = segments.filter((s) => s.weight > 0);
  const total = shown.reduce((s, x) => s + x.weight, 0) || 1;
  const index = shown.findIndex((s) => s.key === sel?.key);
  const current = index >= 0 ? shown[index] : null;
  // Centro del tramo elegido (0 a 1), para ubicar la etiqueta debajo de él.
  const center = index >= 0 ? (shown.slice(0, index).reduce((s, x) => s + x.weight, 0) + shown[index].weight / 2) / total : 0;

  useEffect(() => {
    if (!sel?.pinned) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setSel(null); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [sel?.pinned]);

  function at(e: React.PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = box.width ? Math.min(Math.max((e.clientX - box.left) / box.width, 0), 0.9999) : 0;
    let acc = 0;
    return (shown.find((s) => (acc += s.weight / total) > x) ?? shown[shown.length - 1]).key;
  }
  // Se responde al apoyar el dedo (no al soltarlo): así la etiqueta aparece sin demora.
  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    const key = at(e);
    setSel((cur) => (cur?.pinned && cur.key === key ? null : { key, pinned: true }));
  };
  const hover = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse") return;
    const key = at(e);
    setSel((cur) => (cur?.pinned || cur?.key === key ? cur : { key, pinned: false }));
  };
  const leave = () => setSel((cur) => (cur?.pinned ? cur : null));
  // La barra suele estar dentro de una tarjeta que es un link: el toque no debe abrirla.
  const swallow = (e: React.SyntheticEvent) => { e.preventDefault(); e.stopPropagation(); };

  if (!shown.length) return null;
  const side = center < 0.3 ? { left: 0 } : center > 0.7 ? { right: 0 } : { left: `${center * 100}%`, transform: "translateX(-50%)" };
  return (
    <div ref={ref} className="segbar">
      <div className="segbar-hit" role="button" tabIndex={0} onPointerDown={press} onPointerMove={hover} onPointerLeave={leave} onClick={swallow}
        aria-label={`${label}: ${shown.map((s) => `${s.label} ${pct(s.weight / total)}`).join(", ")}. Tocá un tramo para ver el detalle.`}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { swallow(e); setSel(index + 1 < shown.length ? { key: shown[index + 1].key, pinned: true } : null); } }}>
        <div className={`bar${thin ? " thin" : ""}`} style={track ? { background: track } : undefined}>
          {shown.map((s) => <div key={s.key} style={{ width: `${(s.weight / total) * 100}%`, background: s.color, opacity: current && current.key !== s.key ? 0.35 : 1 }} />)}
        </div>
      </div>
      {current && (
        <div className="seg-cap" role="status" style={side}>
          <i className="dot" style={{ background: current.color }} />
          <b>{current.label}</b>
          <span>{pct(current.weight / total)}{current.detail ? ` · ${current.detail}` : ""}</span>
        </div>
      )}
    </div>
  );
}
