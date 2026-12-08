/**
 * Lectores propios (sin IA) de Inviu:
 *  - "Comprobante de movimientos" (PDF): el libro de caja de la cuenta. Cada fila es
 *    `Operación  Concertación  Liquidación  Descripción  Moneda  Monto`; el monto suele quedar en la
 *    línea siguiente. No trae cantidades ni precios: solo lo que entró y salió de la cuenta.
 *  Las "Tenencias" (Excel) ya las lee bien el lector genérico de planillas (tabular.ts).
 *
 * Criterios:
 *  - Las cauciones colocadoras (prestar los pesos a un día) no son aportes ni retiros: la plata
 *    vuelve sola. Solo se registra el interés, cuando la colocación y su vencimiento están en el
 *    mismo reporte.
 *  - Dividendos y rentas llegan en dos filas: la del cobro (USD) y un cargo chico en pesos (gastos),
 *    que se guarda como comisión del mismo activo.
 */
import type { CanonicalImport, ParsedDocument, Transaction } from "../model";
import { parseNumber } from "./normalize";

const ROW = /^(\S.*?) (\d{2}\/\d{2}\/\d{4}) (\d{2}\/\d{2}\/\d{4}) (.*)$/;
const iso = (d: string) => `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}`;
const AMOUNT = /(-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+,\d{2})\s*$/;

export function isInviuMovements(text: string): boolean {
  return /Informaci[oó]n de Movimientos: desde \d{2}\/\d{2}\/\d{4} hasta \d{2}\/\d{2}\/\d{4}/.test(text) && /Operaci[oó]n Concertaci[oó]n Liquidaci[oó]n Descripci[oó]n Monto/.test(text);
}

interface Row { op: string; date: string; settle: string; desc: string; currency: "ARS" | "USD" | null; amount: number | null }

/** Junta las líneas en filas (el monto y a veces la descripción siguen en la línea de abajo). */
function rows(text: string): Row[] {
  const out: Row[] = [];
  let cur: string[] | null = null;
  const flush = () => {
    if (!cur) return;
    const joined = cur.join(" ").replace(/\s+/g, " ").trim();
    const m = joined.match(ROW);
    if (m) {
      let rest = m[4];
      let amount: number | null = null;
      const am = rest.match(AMOUNT);
      if (am) { amount = parseNumber(am[1], ","); rest = rest.slice(0, am.index).trim(); }
      const cm = rest.match(/\b(ARS|USD)\s*$/);
      const currency = cm ? (cm[1] as "ARS" | "USD") : null;
      if (cm) rest = rest.slice(0, cm.index).trim();
      rest = rest.replace(/\s*\/\s*(\$|U\$S)\s*$/, "").trim();
      out.push({ op: m[1], date: iso(m[2]), settle: iso(m[3]), desc: rest, currency, amount });
    }
    cur = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (ROW.test(line)) { flush(); cur = [line]; continue; }
    if (/^(Operaci[oó]n Concertaci[oó]n|ALyC Integral|Tte\. Gral|Tel\. |Informaci[oó]n de Movimientos|P[aá]gina \d|=====)/.test(line)) { flush(); continue; }
    if (cur) cur.push(line);
  }
  flush();
  return out;
}

/** Último tramo de la descripción, con el nombre del activo. Inviu a veces escribe "E. DOLAR" y otras "E.DOLAR": se unifica. */
const lastSegment = (desc: string) => desc.split("/").map((s) => s.trim()).filter(Boolean).at(-1)?.replace(/\.\s+/g, ".").replace(/\s+/g, " ") ?? null;
/** "Boleto / 4238906 / VENTA / 1 / WMT" → WMT. */
const boletoSymbol = (desc: string) => desc.match(/Boleto \/ \d+ \/ [A-Z_]+ \/ \d+ \/ ([^/]+?)(?: \/|$)/)?.[1]?.trim() ?? null;

export function readInviuMovements(text: string, fileName: string): ParsedDocument | null {
  if (!isInviuMovements(text)) return null;
  const list = rows(text);
  const tx: Transaction[] = [];
  const warnings: string[] = [];
  const unknown = new Set<string>();
  const base = (r: Row, type: Transaction["type"], symbol: string | null, amount: number | null, description: string): Transaction =>
    ({ date: r.date, type, symbol, quantity: null, price: null, fees: null, amount, currency: r.currency ?? "ARS", description });

  // Cauciones: colocación (sale la plata) y vencimiento (vuelve con interés), emparejados por fecha.
  const placements = list.filter((r) => r.op === "Colocación" && r.amount != null);
  const expirations = list.filter((r) => /REPURCHASE_AGREEMENT_EXPIRATION/.test(r.op) && r.amount != null);
  const used = new Set<Row>();
  // Un movimiento por mes y moneda, con la suma de los intereses (son uno por día hábil).
  const byMonth = new Map<string, { date: string; currency: Row["currency"]; total: number; n: number }>();
  for (const e of expirations) {
    const p = placements.find((x) => !used.has(x) && x.date === e.date && x.currency === e.currency);
    if (!p) continue;
    used.add(p);
    const interest = e.amount! + p.amount!; // p.amount es negativo
    if (interest <= 0.004) continue;
    const key = `${e.settle.slice(0, 7)}|${e.currency}`;
    const cur = byMonth.get(key) ?? { date: e.settle, currency: e.currency, total: 0, n: 0 };
    byMonth.set(key, { date: e.settle > cur.date ? e.settle : cur.date, currency: e.currency, total: cur.total + interest, n: cur.n + 1 });
  }
  for (const m of byMonth.values()) {
    tx.push({ date: m.date, type: "interest", symbol: null, quantity: null, price: null, fees: null, amount: Math.round(m.total * 100) / 100, currency: m.currency ?? "ARS", description: `Intereses de cauciones colocadoras · ${m.n} ${m.n === 1 ? "colocación" : "colocaciones"} del mes` });
  }

  for (const r of list) {
    if (r.op === "Colocación" || /REPURCHASE_AGREEMENT_EXPIRATION/.test(r.op)) continue;
    if (r.amount == null) { warnings.push(`No se pudo leer el monto de un movimiento del ${r.date.slice(8, 10)}/${r.date.slice(5, 7)}/${r.date.slice(0, 4)} (${r.op}).`); continue; }
    const a = r.amount;
    switch (r.op) {
      case "Compra": tx.push(base(r, "buy", boletoSymbol(r.desc), -Math.abs(a), r.desc)); break;
      case "Venta": tx.push(base(r, "sell", boletoSymbol(r.desc), Math.abs(a), r.desc)); break;
      case "Suscripción": tx.push(base(r, "buy", lastSegment(r.desc), -Math.abs(a), r.desc)); break;
      case "Rescate": tx.push(base(r, "sell", lastSegment(r.desc), Math.abs(a), r.desc)); break;
      case "Ingreso dividendo": tx.push(base(r, a >= 0 ? "dividend" : "fee", lastSegment(r.desc), a, a >= 0 ? r.desc : `Gastos sobre dividendo / ${lastSegment(r.desc)}`)); break;
      case "Renta": tx.push(base(r, a >= 0 ? "interest" : "fee", lastSegment(r.desc), a, a >= 0 ? r.desc : `Gastos sobre renta / ${lastSegment(r.desc)}`)); break;
      case "Retención": tx.push(base(r, a >= 0 ? "capital_return" : "tax", lastSegment(r.desc), a, r.desc)); break;
      case "Depósito": tx.push(base(r, "deposit", null, Math.abs(a), r.desc)); break;
      case "Retiro": tx.push(base(r, "withdrawal", null, -Math.abs(a), r.desc)); break;
      case "LIQUID_BALANCE_PERFORMANCE": tx.push(base(r, "interest", null, a, "Rendimiento diario del saldo")); break;
      default:
        if (/traspaso|devoluci/i.test(`${r.op} ${r.desc}`)) { tx.push(base(r, a >= 0 ? "deposit" : "withdrawal", null, a, `${r.op}: ${r.desc}`)); break; }
        unknown.add(r.op);
        tx.push(base(r, "other", null, a, `${r.op}: ${r.desc}`));
    }
  }
  if (unknown.size) warnings.push(`Movimientos de un tipo que no conocemos, cargados como "otros": ${[...unknown].join(", ")}. Revisalos en Movimientos.`);
  const period = text.match(/Informaci[oó]n de Movimientos: desde (\d{2}\/\d{2}\/\d{4}) hasta (\d{2}\/\d{2}\/\d{4})/);
  const data: CanonicalImport = { platform: "Inviu", accountName: null, currency: "ARS", asOf: period ? iso(period[2]) : null, holdings: [], transactions: tx, cash: null, fx: null };
  return { fileName, kind: "transactions", method: "tabular", data, warnings };
}
