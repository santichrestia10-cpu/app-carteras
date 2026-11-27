/**
 * Alertas configurables por el usuario. Evaluación pura (sin base): recibe las
 * alertas y los precios del momento y devuelve cuáles se disparan.
 */
import { money, moneySigned, pct, price as fmtPrice } from "./format";

export const ALERT_KINDS = ["price_above", "price_below", "day_move"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export const ALERT_KIND_LABEL: Record<AlertKind, string> = {
  price_above: "Sube a",
  price_below: "Baja a",
  day_move: "Se mueve en el día más de",
};

export interface AlertRow {
  id: string;
  portfolio_id: string;
  owner: string;
  kind: AlertKind;
  symbol: string | null;
  threshold: number;
  active: boolean;
  triggered_at: string | null;
}

export interface Market {
  currency: string;
  portfolioName: string;
  positions: Record<string, { price: number | null; changePct: number | null }>;
  total: number;
  dayChange: number | null;
  dayChangePct: number | null;
}

export interface Fired {
  alert: AlertRow;
  title: string;
  body: string;
  /** Las de precio se apagan al dispararse; las de variación diaria vuelven a armarse al día siguiente. */
  deactivate: boolean;
  value: number;
}

/** Fecha de hoy en Argentina (yyyy-mm-dd). */
export function todayAR(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(now);
}

export function describeAlert(a: Pick<AlertRow, "kind" | "symbol" | "threshold">, currency: string): string {
  const who = a.symbol ?? "Toda la cartera";
  if (a.kind === "day_move") return `${who} se mueve más de ${a.threshold.toLocaleString("es-AR")}% en el día`;
  return `${who} ${a.kind === "price_above" ? "sube a" : "baja a"} ${fmtPrice(a.threshold, currency)}`;
}

export function evaluate(alerts: AlertRow[], m: Market, now = new Date()): Fired[] {
  const today = todayAR(now);
  const out: Fired[] = [];
  for (const a of alerts) {
    if (!a.active) continue;
    if (a.kind === "day_move") {
      if (a.triggered_at && todayAR(new Date(a.triggered_at)) === today) continue;
      const change = a.symbol ? m.positions[a.symbol]?.changePct ?? null : m.dayChangePct;
      if (change == null || Math.abs(change) * 100 < a.threshold) continue;
      const title = a.symbol ? `${a.symbol} ${change > 0 ? "sube" : "baja"} ${pct(change)} hoy` : `${m.portfolioName}: ${pct(change)} hoy`;
      const body = a.symbol
        ? `Precio ${fmtPrice(m.positions[a.symbol]?.price, m.currency)}. Tu alerta: moverse más de ${a.threshold}% en el día.`
        : `${moneySigned(m.dayChange, m.currency)} en el día. La cartera vale ${money(m.total, m.currency)}.`;
      out.push({ alert: a, title, body, deactivate: false, value: change });
      continue;
    }
    if (!a.symbol) continue;
    const p = m.positions[a.symbol]?.price;
    if (p == null) continue;
    const hit = a.kind === "price_above" ? p >= a.threshold : p <= a.threshold;
    if (!hit) continue;
    const ch = m.positions[a.symbol]?.changePct;
    out.push({
      alert: a,
      title: `${a.symbol} ${a.kind === "price_above" ? "llegó a" : "bajó a"} ${fmtPrice(p, m.currency)}`,
      body: `${m.portfolioName}${ch != null ? ` · hoy ${pct(ch)}` : ""}. Tu alerta: ${a.kind === "price_above" ? "sube a" : "baja a"} ${fmtPrice(a.threshold, m.currency)}.`,
      deactivate: true,
      value: p,
    });
  }
  return out;
}
