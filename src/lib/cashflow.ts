/**
 * Flujo de una cuenta de billetera o banco (ej. Mercado Pago): cuánta plata entró y cuánta
 * salió cada mes. Sale de los movimientos que ya se cargan para seguir el fondo
 * ("Ingreso al fondo" / "Retiro del fondo"); no se clasifica en qué se gastó.
 *
 * Las salidas incluyen pagos, transferencias (también a cuentas propias) y pases a otras
 * inversiones: por eso se llaman "salidas" y no "gastos".
 */
import type { Transaction } from "./model";

export interface FlowMonth {
  /** "2026-09" */
  month: string;
  /** En la moneda base de la cartera (ej. USD al MEP de cada día). */
  inflow: number;
  outflow: number;
  /** Lo mismo en la moneda original de la cuenta (ej. pesos), si se pudo leer de cada movimiento. */
  inflowOrig: number | null;
  outflowOrig: number | null;
  /** Parte del mes que el reporte no detalla (se completó con el saldo): el mes no es comparable del todo. */
  undetailed: number;
}

export interface CashFlow {
  months: FlowMonth[];
  /** Moneda original de la cuenta, si todos los movimientos la comparten y se pudo leer (ej. "ARS"). */
  origCurrency: string | null;
}

const IN = /^ingreso al fondo/i;
const OUT = /^retiro del fondo/i;
const UNDETAILED = /no detallad/i;
/** "(ARS 28.200,00 · 1.450,00 por USD)": el monto original que deja la conversión de moneda. */
const ORIG = /\(([A-Z]{3}) (-?[\d.]+(?:,\d+)?) ·/;

/** ¿La cartera es una cuenta de billetera o banco (sus aportes y retiros son el día a día)? */
export function isWalletAccount(txs: Transaction[]): boolean {
  return txs.filter((t) => IN.test(t.description ?? "") || OUT.test(t.description ?? "")).length >= 3;
}

/** Entradas y salidas por mes, del más viejo al más nuevo (con los meses sin movimientos en cero). */
export function monthlyFlow(txs: Transaction[]): CashFlow {
  const byMonth = new Map<string, FlowMonth>();
  const origs = new Set<string>();
  let origOk = true;
  for (const t of txs) {
    const d = t.description ?? "";
    const inflow = (t.type === "deposit" && IN.test(d));
    const outflow = (t.type === "withdrawal" && OUT.test(d));
    if (!inflow && !outflow) continue;
    const month = t.date.slice(0, 7);
    const m = byMonth.get(month) ?? { month, inflow: 0, outflow: 0, inflowOrig: 0, outflowOrig: 0, undetailed: 0 };
    const amount = Math.abs(t.amount ?? 0);
    const o = d.match(ORIG);
    const orig = o ? Math.abs(Number(o[2].replace(/\./g, "").replace(",", "."))) : null;
    if (o) origs.add(o[1]); else origOk = false;
    if (inflow) { m.inflow += amount; m.inflowOrig = orig != null && m.inflowOrig != null ? m.inflowOrig + orig : null; }
    else { m.outflow += amount; m.outflowOrig = orig != null && m.outflowOrig != null ? m.outflowOrig + orig : null; }
    if (UNDETAILED.test(d)) m.undetailed += amount;
    byMonth.set(month, m);
  }
  const keys = [...byMonth.keys()].sort();
  if (!keys.length) return { months: [], origCurrency: null };
  // Meses intermedios sin movimientos: en cero, para que el gráfico no los saltee.
  const months: FlowMonth[] = [];
  for (let k = keys[0]; k <= keys.at(-1)!; k = nextMonth(k)) {
    months.push(byMonth.get(k) ?? { month: k, inflow: 0, outflow: 0, inflowOrig: 0, outflowOrig: 0, undetailed: 0 });
  }
  const origCurrency = origOk && origs.size === 1 ? [...origs][0] : null;
  return { months: origCurrency ? months : months.map((m) => ({ ...m, inflowOrig: null, outflowOrig: null })), origCurrency };
}

function nextMonth(k: string): string {
  const [y, m] = k.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** El último mes contra el anterior y contra el promedio de los 6 previos (solo meses completos). */
export function compare(months: FlowMonth[], pick: (m: FlowMonth) => number) {
  const last = months.at(-1);
  if (!last) return null;
  const prevs = months.slice(0, -1);
  const prev = prevs.at(-1) ?? null;
  const window = prevs.slice(-6).filter((m) => !m.undetailed);
  const avg = window.length ? window.reduce((s, m) => s + pick(m), 0) / window.length : null;
  const vs = (base: number | null) => (base && base > 0 ? pick(last) / base - 1 : null);
  return { value: pick(last), prev: prev ? pick(prev) : null, vsPrev: vs(prev ? pick(prev) : null), avg, vsAvg: vs(avg), avgMonths: window.length };
}
