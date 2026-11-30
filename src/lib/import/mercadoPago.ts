/**
 * Lector propio (sin IA) del "Reporte de tenencia y rendimientos" de Mercado Pago, en sus
 * versiones trimestral y anual.
 *
 * Lo que se aprendió con los reportes reales (2024 a 2026):
 *  - Las filas son siempre "Suscripción" (entra plata), "Rescate" (sale plata) o
 *    "Rendimientos obtenidos". Las dos primeras traen cuotapartes y su valor.
 *  - El trimestral se corta en 7 páginas: en un trimestre con muchos movimientos faltan
 *    los PRIMEROS días (el detalle arranca, por ejemplo, el 6/4 en vez del 1/4). El saldo y
 *    el rendimiento del encabezado sí son del trimestre completo.
 *  - El rendimiento del encabezado puede diferir un poco de la suma de las filas.
 *
 * Por eso, además de leer las filas, `fillReportGaps` cierra cada trimestre con el saldo del
 * período anterior: saldo inicial + suscripciones − rescates + rendimiento = saldo final.
 * Lo que no cierra es lo que el reporte no detalla, y se carga como un movimiento aparte.
 */
import type { ParsedDocument, ReportPeriod, Transaction } from "../model";

const MONTHS: Record<string, string> = {
  enero: "01", febrero: "02", marzo: "03", abril: "04", mayo: "05", junio: "06",
  julio: "07", agosto: "08", septiembre: "09", setiembre: "09", octubre: "10", noviembre: "11", diciembre: "12",
};
const num = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));
const pad = (n: string) => n.padStart(2, "0");
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Descripciones de las filas que agrega la app (las reconocen la billetera y el gráfico de flujo). */
export const UNDETAILED_IN = "Suscripción no detallada por Mercado Pago";
export const UNDETAILED_OUT = "Rescate no detallado por Mercado Pago";
export const OPENING = "Suscripción: saldo al inicio del período";

/** ¿Es un reporte de tenencia y rendimientos de Mercado Pago? */
export function isMercadoPagoReport(text: string): boolean {
  const t = plain(text);
  return /reporte de tenencia/.test(t) && /mercado ?(libre|pago|fondo)/.test(t) && /desde el \d{1,2} de \w+ hasta el \d{1,2} de \w+ de \d{4}/.test(t);
}

const ROW = /(\d{2})-(\d{2})-(\d{4})\s+(Rescate|Suscripci[oó]n|Rendimientos obtenidos)\s+(?:([\d.]+,\d+)\s+\$\s*([\d.]+,\d+)\s+)?\$\s*(-?[\d.]+,\d+)/g;

/** Lee el reporte. Devuelve null si no es un reporte de Mercado Pago o no se entiende el período. */
export function readMercadoPagoReport(text: string, fileName: string): ParsedDocument | null {
  if (!isMercadoPagoReport(text)) return null;
  const p = plain(text).match(/desde el (\d{1,2}) de (\w+) hasta el (\d{1,2}) de (\w+) de (\d{4})/);
  if (!p || !MONTHS[p[2]] || !MONTHS[p[4]]) return null;
  const year = p[5];
  const start = `${year}-${MONTHS[p[2]]}-${pad(p[1])}`;
  const end = `${year}-${MONTHS[p[4]]}-${pad(p[3])}`;
  const bal = text.match(/(?:Dinero disponible|De tu dinero disponible):\s*\$\s*([\d.]+,\d+)/i);
  if (!bal) return null;
  const balance = num(bal[1]);
  const yld = text.match(/De tu dinero invertido:\s*\$\s*([\d.]+,\d+)/i);
  const yieldTotal = yld ? num(yld[1]) : null;

  const transactions: Transaction[] = [];
  for (const m of text.matchAll(ROW)) {
    const [, d, mo, y, kind, q, price, amt] = m;
    const date = `${y}-${mo}-${d}`;
    const amount = Math.abs(num(amt));
    const k = plain(kind);
    if (k.startsWith("rend")) {
      transactions.push({ date, type: "interest", symbol: null, quantity: null, price: null, amount, fees: null, currency: "ARS", description: "Rendimientos obtenidos" });
      continue;
    }
    const inflow = k.startsWith("suscrip");
    transactions.push({
      date, type: inflow ? "deposit" : "withdrawal", symbol: "MERCADO FONDO", quantity: q ? num(q) : null, price: price ? num(price) : null,
      amount: inflow ? amount : -amount, fees: null, currency: "ARS", description: inflow ? "Suscripción" : "Rescate",
    });
  }
  const detailed = /detalle de movimientos/i.test(text);
  const period: ReportPeriod = { provider: "mercadopago", start, end, balance, yieldTotal, detailed };
  // Sin avisos por archivo: si al reporte le faltan movimientos se explica una sola vez, en
  // `fillReportGaps`, y solo cuando de verdad no cierra (que el detalle arranque el día 2 no dice nada:
  // el 1 puede no haber habido movimientos).
  const warnings: string[] = [];
  return {
    fileName, kind: "transactions", method: "tabular",
    data: { platform: "Mercado Pago", accountName: null, currency: "ARS", asOf: end, holdings: [], transactions, cash: balance, fx: null },
    warnings, period,
  };
}

/** Saldo conocido al final de un período (de esta carga o de un reporte cargado antes). */
export interface KnownBalance { end: string; balance: number }

const dmy = (d: string) => d.split("-").reverse().join("/");
const money = (n: number) => `$ ${n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const QUARTER = ["1.er", "2.º", "3.er", "4.º"];
const periodName = (p: ReportPeriod) => {
  const m = Number(p.start.slice(5, 7));
  const months = (Number(p.end.slice(5, 7)) - m + 1);
  return months === 3 && (m - 1) % 3 === 0 ? `${QUARTER[(m - 1) / 3]} trim. ${p.start.slice(0, 4)}` : `${dmy(p.start)} al ${dmy(p.end)}`;
};

/**
 * Cierra cada reporte con detalle contra el saldo del período anterior y agrega, el primer día
 * del período, lo que el reporte no detalla. Modifica `docs`. Devuelve avisos para el usuario.
 *
 * `known` son saldos de reportes cargados en cargas anteriores (para no volver a sumar el
 * saldo que ya está en la cartera).
 */
export function fillReportGaps(docs: ParsedDocument[], known: KnownBalance[] = []): string[] {
  const notes: string[] = [];
  const filled: string[] = [];
  let openingNote: string | null = null;
  const reports = docs.filter((d) => d.period?.provider === "mercadopago");
  if (!reports.length) return notes;
  const balances: (KnownBalance & { stored: boolean })[] = [
    ...known.map((k) => ({ ...k, stored: true })),
    ...reports.map((d) => ({ end: d.period!.end, balance: d.period!.balance, stored: false })),
  ];
  const detailed = reports.filter((x) => x.period!.detailed).sort((a, b) => a.period!.start.localeCompare(b.period!.start));
  for (const [i, d] of detailed.entries()) {
    const p = d.period!;
    // Saldo de partida: el último saldo informado antes de que empiece el período.
    const prior = balances.filter((b) => b.end < p.start).sort((a, b) => a.end.localeCompare(b.end)).at(-1) ?? null;
    const rows = d.data.transactions;
    const inflow = rows.filter((t) => t.type === "deposit").reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);
    const outflow = rows.filter((t) => t.type === "withdrawal").reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);
    const yields = p.yieldTotal ?? rows.filter((t) => t.type === "interest").reduce((s, t) => s + (t.amount ?? 0), 0);
    const startBalance = prior?.balance ?? 0;
    // Tolerancia: centavos de redondeo.
    const gap = p.balance - (startBalance + inflow - outflow + yields);
    const firstPriced = [...rows].sort((a, b) => a.date.localeCompare(b.date)).find((t) => t.price);
    const price = firstPriced?.price ?? null;
    const opening = !prior;
    const extra: Transaction[] = [];
    // El primer período de la carga parte de un saldo que trae un reporte anual de esta misma carga
    // (no de una carga anterior): ese saldo entra como saldo inicial, para que cuente como aportado.
    if (i === 0 && prior && !prior.stored && prior.balance > 0) {
      extra.push({ date: p.start, type: "deposit", symbol: "MERCADO FONDO", quantity: price ? prior.balance / price : null, price, amount: prior.balance, fees: null, currency: "ARS", description: OPENING });
    }
    if (Math.abs(gap) >= 1) {
      extra.push({
        date: p.start, type: gap > 0 ? "deposit" : "withdrawal", symbol: "MERCADO FONDO",
        quantity: price ? Math.abs(gap) / price : null, price, amount: gap, fees: null, currency: "ARS", description: opening ? OPENING : gap > 0 ? UNDETAILED_IN : UNDETAILED_OUT,
      });
    }
    d.data.transactions = [...extra, ...rows];
    if (Math.abs(gap) < 1) continue;
    if (opening) openingNote = `No hay un reporte anterior al ${dmy(p.start)}: el saldo con el que arrancó la cuenta y lo que ese primer reporte no detalla entran juntos como saldo inicial (${money(gap)}).`;
    else filled.push(`${periodName(p)}: ${gap > 0 ? "+" : "−"}${money(Math.abs(gap))} de ${gap > 0 ? "ingresos" : "retiros"}`);
  }
  // Un solo aviso para toda la carga, en vez de uno por archivo.
  if (filled.length) {
    notes.push(`Mercado Pago corta el reporte trimestral en 7 páginas y, en los trimestres con muchos movimientos, deja afuera los primeros días. Para que cada trimestre cierre con su saldo, la app completó lo que falta (queda marcado como "no detallado"): ${filled.join("; ")}.`);
  }
  if (openingNote) notes.push(openingNote);
  return notes;
}
