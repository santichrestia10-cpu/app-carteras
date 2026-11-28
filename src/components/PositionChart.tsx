"use client";
/** Gráfico de la evolución de una posición: valor en la cartera, con sus compras y ventas. */
import { useEffect, useRef, useState } from "react";
import { date, money, price, qty } from "@/lib/format";

type Pt = { date: string; value: number; price: number; quantity: number };
type Trade = { date: string; type: "buy" | "sell" | "split"; quantity: number | null; price: number | null; amount: number | null };
type Data = { points: Pt[]; trades: Trade[]; cost?: number | null; note: string | null; retry?: boolean };
export type ChartInput = { portfolioId: string; symbol: string; quantity: number; price: number | null; cost: number | null; local: boolean };

// Caché en memoria: una posición ya vista (o precargada) abre al instante.
const cache = new Map<string, Promise<Data>>();
const keyOf = (i: ChartInput) => `${i.portfolioId}|${i.symbol}|${i.quantity}`;

export function loadChart(i: ChartInput): Promise<Data> {
  const k = keyOf(i);
  const hit = cache.get(k);
  if (hit) return hit;
  const qs = new URLSearchParams({ s: i.symbol, q: String(i.quantity), ...(i.price != null ? { p: String(i.price) } : {}), ...(i.cost != null ? { c: String(i.cost) } : {}), ...(i.local ? { local: "1" } : {}) });
  const req = fetch(`/api/carteras/${i.portfolioId}/posicion?${qs}`)
    .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j as Data; })
    .then((d) => { if (d.retry) cache.delete(k); return d; })
    .catch((e) => { cache.delete(k); throw e; });
  cache.set(k, req);
  return req;
}

/** Precarga en segundo plano, de a una, los gráficos de una lista de posiciones. */
export async function prefetchCharts(list: ChartInput[]) {
  for (const i of list) {
    try { await loadChart(i); } catch { /* se reintenta al abrir */ }
  }
}

export default function PositionChart({ input, currency }: { input: ChartInput; currency: string }) {
  const { symbol } = input;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [mode, setMode] = useState<"value" | "price">("value");
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => loadChart(input)
      .then((d) => { if (!alive) return; setData(d); if (d.retry) timer = setTimeout(run, 20_000); })
      .catch((e: Error) => alive && setError(e.message || "No se pudo cargar el gráfico."));
    run();
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.portfolioId, input.symbol, input.quantity]);

  if (error) return <div className="xs muted">{error}</div>;
  if (!data) return <div className="sk" style={{ height: 170, borderRadius: 12 }} aria-label="Cargando gráfico" />;

  const pts = data.points;
  if (pts.length < 2) {
    return (
      <div className="stack-sm">
        {data.note && <span className="xs muted">{data.note}</span>}
        <TradeList trades={data.trades} currency={currency} />
      </div>
    );
  }

  const W = 340, H = 170, m = { t: 12, r: 8, b: 20, l: 8 };
  const t = (d: string) => Date.parse(d);
  const x0 = t(pts[0].date), x1 = Math.max(t(pts.at(-1)!.date), x0 + 1);
  const key = (p: Pt) => (mode === "value" ? p.value : p.price);
  const vals = pts.map(key);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.1 || hi * 0.05 || 1; lo = Math.max(0, lo - pad); hi += pad;
  const X = (d: string) => m.l + ((t(d) - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v: number) => H - m.b - ((v - lo) / (hi - lo)) * (H - m.t - m.b);
  const path = pts.map((p) => `${X(p.date)},${Y(key(p))}`).join(" ");
  const area = `${X(pts[0].date)},${H - m.b} ${path} ${X(pts.at(-1)!.date)},${H - m.b}`;
  // Verde o rojo según la ganancia: en "valor", contra lo invertido; en "precio", contra el inicio.
  const up = mode === "value" && data.cost ? pts.at(-1)!.value >= data.cost : pts.at(-1)!.price >= pts[0].price;
  const color = up ? "var(--pos)" : "var(--neg)";
  const markers = data.trades.filter((tr) => tr.type !== "split" && tr.date >= pts[0].date).map((tr) => {
    const near = pts.reduce((a, b) => (Math.abs(t(b.date) - t(tr.date)) < Math.abs(t(a.date) - t(tr.date)) ? b : a));
    return { ...tr, x: X(tr.date), y: Y(key(near)) };
  });
  const h = hover != null ? pts[hover] : pts.at(-1)!;
  const costLine = mode === "value" && data.cost && data.cost > lo && data.cost < hi ? Y(data.cost) : null;

  function move(e: React.PointerEvent<SVGRectElement>) {
    const box = ref.current!.getBoundingClientRect();
    const xx = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(X(p.date) - xx) < Math.abs(X(pts[best].date) - xx)) best = i; });
    setHover(best);
  }

  const tradeOn = markers.filter((mk) => mk.date === h.date);
  return (
    <div className="stack-sm" style={{ gap: 8 }}>
      <div className="row" style={{ alignItems: "center" }}>
        <div className="chips" role="group" aria-label="Qué mostrar">
          <button type="button" className="chip" style={{ height: 30 }} aria-pressed={mode === "value"} onClick={() => setMode("value")}>Valor en cartera</button>
          <button type="button" className="chip" style={{ height: 30 }} aria-pressed={mode === "price"} onClick={() => setMode("price")}>Precio</button>
        </div>
      </div>
      <div className="row xs" style={{ minHeight: 32, alignItems: "flex-end" }}>
        <div className="stack-sm" style={{ gap: 1 }}>
          <span className="muted">{hover != null ? date(h.date) : "Hoy"}</span>
          <span className="strong small num">{mode === "value" ? money(h.value, currency) : price(h.price, currency)}</span>
        </div>
        <div className="stack-sm" style={{ gap: 1, textAlign: "right" }}>
          <span className="muted">{qty(h.quantity)} × {price(h.price, currency)}</span>
          {tradeOn.map((tr, i) => <span key={i} className={`strong ${tr.type === "buy" ? "pos" : "neg"}`}>{tr.type === "buy" ? "Compra" : "Venta"} {qty(tr.quantity)}</span>)}
        </div>
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", touchAction: "pan-y" }} role="img" aria-label={`Evolución de ${symbol}`}>
        <defs>
          <linearGradient id={`g-${symbol}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{ stopColor: up ? "var(--pos)" : "var(--neg)" }} stopOpacity="0.18" /><stop offset="1" style={{ stopColor: up ? "var(--pos)" : "var(--neg)" }} stopOpacity="0" /></linearGradient>
        </defs>
        <polygon points={area} fill={`url(#g-${symbol})`} />
        {costLine != null && (
          <g><line x1={m.l} x2={W - m.r} y1={costLine} y2={costLine} stroke="var(--c2)" strokeDasharray="4 4" strokeWidth="1" />
            <text x={W - m.r} y={costLine - 4} textAnchor="end" fontSize="10" fill="var(--muted)">costo</text></g>
        )}
        <polyline points={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        {markers.map((mk, i) => (
          <g key={i}>
            <circle cx={mk.x} cy={mk.y} r="5.5" fill={mk.type === "buy" ? "var(--pos)" : "var(--neg)"} stroke="var(--surface)" strokeWidth="1.5" />
            <text x={mk.x} y={mk.y + 3} textAnchor="middle" fontSize="7" fontWeight="700" fill="var(--surface)">{mk.type === "buy" ? "C" : "V"}</text>
          </g>
        ))}
        {hover != null && <line x1={X(h.date)} x2={X(h.date)} y1={m.t} y2={H - m.b} stroke="var(--c2)" strokeWidth="1" />}
        {hover != null && <circle cx={X(h.date)} cy={Y(key(h))} r="4" fill={color} />}
        <text x={m.l} y={H - 4} fontSize="10" fill="var(--muted)">{date(pts[0].date)}</text>
        <text x={W - m.r} y={H - 4} fontSize="10" fill="var(--muted)" textAnchor="end">Hoy</text>
        <rect x="0" y="0" width={W} height={H} fill="transparent" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} />
      </svg>
      <div className="xs muted" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <span><i className="dot" style={{ background: "var(--pos)" }} /> C compra</span>
        <span><i className="dot" style={{ background: "var(--neg)" }} /> V venta</span>
        {costLine != null && <span>– – costo total</span>}
      </div>
    </div>
  );
}

function TradeList({ trades, currency }: { trades: Trade[]; currency: string }) {
  if (!trades.length) return null;
  return (
    <div className="stack-sm" style={{ gap: 0 }}>
      {trades.slice().reverse().slice(0, 6).map((tr, i) => (
        <div key={i} className="row xs" style={{ padding: "5px 0", borderBottom: "1px solid var(--line-soft)" }}>
          <span><b className={tr.type === "buy" ? "pos" : tr.type === "sell" ? "neg" : ""}>{tr.type === "buy" ? "Compra" : tr.type === "sell" ? "Venta" : "Split"}</b> {tr.quantity ? qty(tr.quantity) : ""}{tr.price ? ` × ${price(tr.price, currency)}` : ""}</span>
          <span className="muted">{date(tr.date)}{tr.amount ? ` · ${money(Math.abs(tr.amount), currency)}` : ""}</span>
        </div>
      ))}
    </div>
  );
}
