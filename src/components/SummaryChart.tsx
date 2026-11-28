"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { date, money, moneySigned, pct, tone } from "@/lib/format";

export type ChartPoint = {
  date: string; value: number; contributions: number | null; benchmark: number | null;
  cash: number | null; top?: { symbol: string; value: number }[]; live?: boolean; source?: "corte" | "calculado";
};

const RANGES = [{ k: "all", l: "Todo", m: 0 }, { k: "6m", l: "6M", m: 6 }, { k: "3m", l: "3M", m: 3 }, { k: "1m", l: "1M", m: 1 }] as const;

/**
 * Gráfico del Resumen: al tocarlo o pasar el mouse muestra de qué está hecho
 * el valor de ese día (invertido, efectivo, aportes, resultado, índice y las
 * posiciones más grandes). Sin tocar, muestra el valor de ahora.
 */
export default function SummaryChart({ points, currency, benchmark, evolutionHref }: { points: ChartPoint[]; currency: string; benchmark: string; evolutionHref?: string }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["k"]>("all");
  const [sel, setSel] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);

  const data = useMemo(() => {
    const m = RANGES.find((r) => r.k === range)!.m;
    if (!m || points.length < 2) return points;
    const last = new Date(points.at(-1)!.date);
    last.setUTCMonth(last.getUTCMonth() - m);
    const from = last.toISOString().slice(0, 10);
    const f = points.filter((p) => p.date >= from);
    return f.length >= 2 ? f : points;
  }, [points, range]);

  if (data.length < 2) return null;
  const W = 320, H = 120, pad = 6;
  const vals = data.flatMap((p) => [p.value, p.contributions ?? p.value]);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const X = (i: number) => (i / (data.length - 1)) * W;
  const Y = (v: number) => H - pad - ((v - lo) / span) * (H - 2 * pad);
  const line = data.map((p, i) => `${X(i)},${Y(p.value)}`).join(" ");
  const area = `0,${H} ${line} ${W},${H}`;
  const contrib = data.filter((p) => p.contributions != null).length > 1
    ? data.map((p, i) => (p.contributions != null ? `${X(i)},${Y(p.contributions)}` : null)).filter(Boolean).join(" ")
    : null;
  const idx = sel ?? data.length - 1;
  const p = data[idx];
  const first = data[0];
  // Resultado del período: lo que cambió el valor sin contar la plata que entró o salió.
  const change = p.value - first.value - ((p.contributions ?? 0) - (first.contributions ?? 0));
  const net = p.contributions != null ? p.value - p.contributions : null;
  const vsB = p.benchmark != null ? p.value - p.benchmark : null;
  const invested = p.cash != null ? p.value - p.cash : null;

  function pick(e: React.PointerEvent<SVGSVGElement>) {
    const box = ref.current!.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    setSel(Math.max(0, Math.min(data.length - 1, Math.round((x / W) * (data.length - 1)))));
  }

  return (
    <div className="stack-sm" style={{ gap: 10, marginTop: 6 }}>
      <div style={{ position: "relative" }}>
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img"
          aria-label="Evolución del valor de la cuenta. Tocá el gráfico para ver el detalle de cada fecha."
          style={{ touchAction: "pan-y", cursor: "crosshair", display: "block" }}
          onPointerDown={pick} onPointerMove={(e) => { if (e.pointerType === "mouse" || e.buttons) pick(e); }}
          onPointerLeave={(e) => { if (e.pointerType === "mouse") setSel(null); }}>
          <defs>
            <linearGradient id="sc-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.16" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <polygon points={area} fill="url(#sc-fill)" />
          {contrib && <polyline points={contrib} fill="none" stroke="var(--c2)" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
          <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {sel != null && <line x1={X(idx)} x2={X(idx)} y1={0} y2={H} stroke="var(--muted)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        </svg>
        <span aria-hidden="true" style={{ position: "absolute", left: `calc(${(X(idx) / W) * 100}% - 5px)`, top: Y(p.value) - 5, width: 10, height: 10, borderRadius: 99, background: "var(--accent)", border: "2px solid #fff", boxShadow: "0 0 0 1px var(--accent)", pointerEvents: "none" }} />
      </div>

      <div className="stack-sm" style={{ gap: 8 }}>
        <div className="chips" role="group" aria-label="Período">
          {RANGES.map((r) => (
            <button key={r.k} type="button" className="chip" style={{ height: 32 }} aria-pressed={range === r.k} onClick={() => { setRange(r.k); setSel(null); }}>{r.l}</button>
          ))}
        </div>
        <div className="row small">
          <span className="muted">Resultado {sel != null ? "hasta acá" : "del período"}</span>
          <span className={`strong num ${tone(change)}`}>{moneySigned(change, currency)}</span>
        </div>
      </div>

      <div style={{ background: "var(--bg)", borderRadius: 12, padding: "10px 12px" }} className="stack-sm" aria-live="polite">
        <div className="row">
          <span className="small strong">{p.live ? "Ahora" : date(p.date)}{p.source === "corte" ? " · corte cargado" : ""}</span>
          <span className="small strong num">{money(p.value, currency)}</span>
        </div>
        <div className="stack-sm" style={{ gap: 4, fontSize: 13 }}>
          {invested != null && <Line k="Invertido" v={money(invested, currency)} />}
          {p.cash != null && <Line k="Efectivo" v={money(p.cash, currency)} />}
          {p.contributions != null && <Line k="Aportes" v={money(p.contributions, currency)} />}
          {net != null && <Line k="Resultado vs aportes" v={`${moneySigned(net, currency)}${p.contributions != null && p.contributions > 0 ? ` (${pct(net / p.contributions)})` : ""}`} cls={tone(net)} />}
          {vsB != null && <Line k={`Vs ${benchmark}`} v={moneySigned(vsB, currency)} cls={tone(vsB)} />}
        </div>
        {p.top && p.top.length > 0 && (
          <div className="xs muted">Mayores posiciones: {p.top.map((t) => `${t.symbol} ${money(t.value, currency)}`).join(" · ")}</div>
        )}
        {sel == null && <span className="xs muted">Tocá o deslizá sobre el gráfico para ver cualquier semana.</span>}
      </div>
      {evolutionHref && <Link href={evolutionHref} className="link-btn" style={{ alignSelf: "flex-start", padding: 0 }}>Ver evolución completa →</Link>}
    </div>
  );
}

function Line({ k, v, cls = "" }: { k: string; v: string; cls?: string }) {
  return <div className="row"><span className="muted">{k}</span><span className={`num strong ${cls}`} style={{ whiteSpace: "nowrap" }}>{v}</span></div>;
}
