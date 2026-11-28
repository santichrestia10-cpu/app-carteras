"use client";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { date, money, moneySigned, tone } from "@/lib/format";

type Point = { date: string; value: number; contributions: number | null; benchmark: number | null; live?: boolean };
const RANGES = [{ k: "all", l: "Todo", m: 0 }, { k: "6m", l: "6M", m: 6 }, { k: "3m", l: "3M", m: 3 }, { k: "1m", l: "1M", m: 1 }] as const;

/** ¿Pantalla ancha? En la compu el gráfico usa otra proporción para aprovechar el ancho sin quedar altísimo. */
const WIDE = "(min-width: 1024px)";
const watchWide = (cb: () => void) => { const mq = window.matchMedia(WIDE); mq.addEventListener("change", cb); return () => mq.removeEventListener("change", cb); };

export default function EvolutionChart({ points, currency, benchmark }: { points: Point[]; currency: string; benchmark: string }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["k"]>("all");
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const wide = useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => false);
  const data = useMemo(() => {
    const m = RANGES.find((r) => r.k === range)!.m;
    if (!m) return points;
    const last = new Date(points.at(-1)!.date);
    last.setUTCMonth(last.getUTCMonth() - m);
    const from = last.toISOString().slice(0, 10);
    const f = points.filter((p) => p.date >= from);
    return f.length >= 2 ? f : points;
  }, [points, range]);

  if (new Set(points.map((p) => p.date)).size < 2) {
    return <div className="empty">El gráfico aparece cuando haya cortes de al menos dos fechas distintas. Se arma solo con cada carga semanal, o podés subir el historial de tu planilla.</div>;
  }

  const W = wide ? 860 : 340, H = wide ? 340 : 220, m = { t: 10, r: 12, b: 26, l: wide ? 58 : 48 };
  const font = wide ? 12 : 10;
  const t = (d: string) => Date.parse(d);
  const x0 = t(data[0].date), x1 = Math.max(t(data.at(-1)!.date), x0 + 1);
  const vals = data.flatMap((p) => [p.value, p.contributions, p.benchmark]).filter((v): v is number => v != null);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const padY = (hi - lo) * 0.08 || hi * 0.05 || 1; lo -= padY; hi += padY;
  const X = (d: string) => m.l + ((t(d) - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v: number) => H - m.b - ((v - lo) / (hi - lo)) * (H - m.t - m.b);
  const line = (key: "value" | "contributions" | "benchmark") => data.filter((p) => p[key] != null).map((p) => `${X(p.date)},${Y(p[key]!)}`).join(" ");
  const ticks = Array.from({ length: 4 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 4);
  const fmtAx = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 2 })}M` : `${Math.round(v / 1e3).toLocaleString("es-AR")}k`);
  const h = hover != null ? data[hover] : null;

  function move(e: React.PointerEvent<SVGRectElement>) {
    const box = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    data.forEach((p, i) => { if (Math.abs(X(p.date) - px) < Math.abs(X(data[best].date) - px)) best = i; });
    setHover(best);
  }

  return (
    <div className="stack">
      <div className="chips" role="group" aria-label="Período">
        {RANGES.map((r) => <button key={r.k} type="button" className="chip" aria-pressed={range === r.k} onClick={() => setRange(r.k)}>{r.l}</button>)}
      </div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }} className="xs muted">
        <span><i className="dot" style={{ background: "var(--c1)", height: 3, width: 14 }} /> Cuenta</span>
        <span><i className="dot" style={{ background: "var(--c4)", height: 3, width: 14 }} /> {benchmark}</span>
        <span><i className="dot" style={{ background: "var(--c2)", height: 3, width: 14 }} /> Aportes</span>
      </div>
      <div style={{ position: "relative" }}>
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Evolución del valor de la cuenta, de los aportes y del índice de referencia">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} stroke="var(--line-soft)" />
              <text x={m.l - 6} y={Y(v)} dy="0.32em" textAnchor="end" fontSize={font} fill="var(--muted)">{fmtAx(v)}</text>
            </g>
          ))}
          <text x={m.l} y={H - 6} fontSize={font} fill="var(--muted)">{date(data[0].date)}</text>
          <text x={W - m.r} y={H - 6} fontSize={font} fill="var(--muted)" textAnchor="end">{date(data.at(-1)!.date)}</text>
          <polyline points={line("contributions")} fill="none" stroke="var(--c2)" strokeWidth="2" strokeDasharray="4 4" />
          <polyline points={line("benchmark")} fill="none" stroke="var(--c4)" strokeWidth="2" />
          <polyline points={line("value")} fill="none" stroke="var(--c1)" strokeWidth="2.5" strokeLinejoin="round" />
          {data.map((p) => <circle key={p.date} cx={X(p.date)} cy={Y(p.value)} r={wide ? 3.5 : 3} fill="var(--c1)" />)}
          {h && <line x1={X(h.date)} x2={X(h.date)} y1={m.t} y2={H - m.b} stroke="var(--muted)" strokeWidth="1" />}
          <rect x={m.l} y={m.t} width={W - m.l - m.r} height={H - m.t - m.b} fill="transparent" style={{ touchAction: "pan-y" }}
            onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} />
        </svg>
        {h && (
          <div className="chart-tip" style={{ top: 8, ...(X(h.date) > W / 2 ? { left: 8 } : { right: 8 }) }}>
            <div className="strong">{date(h.date)}</div>
            {/* Cada renglón va del color de su línea en el gráfico. */}
            <TipRow color="var(--c1)" label="Cuenta" value={money(h.value, currency)} />
            {h.benchmark != null && <TipRow color="var(--c4)" label={benchmark} value={money(h.benchmark, currency)} />}
            {h.contributions != null && <TipRow color="var(--c2)" text="var(--c8)" label="Aportes" value={money(h.contributions, currency)} />}
            {h.benchmark != null && (
              <div className={`tip-row tip-diff ${tone(h.value - h.benchmark)}`}>
                <span>Cuenta vs {benchmark}</span><b>{moneySigned(h.value - h.benchmark, currency)}</b>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Renglón del cartel: la marca y el texto llevan el color de la línea (`text` lo oscurece si el de la línea es muy claro para leerse). */
function TipRow({ color, text, label, value }: { color: string; text?: string; label: string; value: string }) {
  return (
    <div className="tip-row" style={{ color: text ?? color }}>
      <span><i className="tip-mark" style={{ background: color }} />{label}</span>
      <b>{value}</b>
    </div>
  );
}
