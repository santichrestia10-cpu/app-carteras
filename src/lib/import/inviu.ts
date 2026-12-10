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

/* ───────────────────────── Estado de cuenta ("voucher") ───────────────────────── */

const SROW = /^(\d{1,2}\/\d{1,2}\/\d{4}) (\d{1,2}\/\d{1,2}\/\d{4}) (.*)$/;
const NUM = "(-?(?:\\d{1,3}(?:\\.\\d{3})+|\\d+),\\d+|-)";
/** Fila completa: descripción + tipo + ticker, y después Cantidad · Precio · Bruto · Neto · Saldo (número o "-"). */
const FULL = new RegExp(`^(\\d{1,2}\\/\\d{1,2}\\/\\d{4}) (\\d{1,2}\\/\\d{1,2}\\/\\d{4}) (.*?) ${NUM} ${NUM} ${NUM} ${NUM} ${NUM}$`);
const isoLoose = (d: string) => { const [dd, mm, yy] = d.split("/"); return `${yy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`; };
const num = (s: string) => (s === "-" ? null : parseNumber(s, ","));

export function isInviuStatement(text: string): boolean {
  return /Cuenta comitente:/.test(text) && /Descripci[oó]n Tipo de Operaci[oó]n Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo/.test(text);
}

interface SRow {
  date: string; settle: string; text: string;
  quantity: number | null; price: number | null; gross: number | null; net: number | null; balance: number | null;
  /** Sección: libro de caja (moneda) o libro de un instrumento (ticker). */
  section: { kind: "cash"; currency: "ARS" | "USD" } | { kind: "instrument"; ticker: string; name: string };
}

/** Recorre el estado de cuenta: libros de caja (pesos y dólares) y libro de cada instrumento. */
function statementRows(text: string): { rows: SRow[]; broken: number; balances: Map<string, number> } {
  const rows: SRow[] = [];
  /** Saldo final de cada libro ("- - Saldo al …"): "cash|ARS", "cash|USD" o el ticker. */
  const balances = new Map<string, number>();
  let broken = 0;
  let section: SRow["section"] | null = null;
  let mode: "cash" | "instruments" | "ignore" = "ignore";
  let cur: string[] | null = null;
  const flush = () => {
    if (!cur) return;
    const joined = cur.join(" ").replace(/\s+/g, " ").trim();
    const m = joined.match(FULL);
    if (m && section) {
      rows.push({ date: isoLoose(m[1]), settle: isoLoose(m[2]), text: m[3].trim(), quantity: num(m[4]), price: num(m[5]), gross: num(m[6]), net: num(m[7]), balance: num(m[8]), section });
    } else if (section) broken++;
    cur = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || /^=====\d+$/.test(line)) continue;
    if (SROW.test(line)) { flush(); cur = [line]; if (FULL.test(line)) flush(); continue; }
    if (cur) {
      cur.push(line);
      if (FULL.test(cur.join(" ").replace(/\s+/g, " ").trim())) flush();
      continue;
    }
    const sal = line.match(/^- - Saldo al \S+ - - - - - - (\S+)$/);
    if (sal && section) { const v = num(sal[1]); if (v != null) balances.set(section.kind === "cash" ? `cash|${section.currency}` : section.ticker, v); continue; }
    if (/^- - Saldo al /.test(line) || /^(Fecha de|Concertaci[oó]n|Liquidaci[oó]n|Descripci[oó]n Tipo de Operaci[oó]n|Fecha de Concertaci[oó]n Fecha de Liquidaci[oó]n)/.test(line)) continue;
    if (/^Disponible - Cartera monetaria/i.test(line)) { mode = "cash"; section = null; continue; }
    if (/^Disponible - Instrumentos/i.test(line)) { mode = "instruments"; section = null; continue; }
    if (/^No disponible/i.test(line)) { mode = "ignore"; section = null; continue; }
    if (mode === "cash") {
      if (/^PESOS - \$/.test(line)) section = { kind: "cash", currency: "ARS" };
      else if (/^D[oó]lar MEP - U\$S/.test(line)) section = { kind: "cash", currency: "USD" };
      continue;
    }
    if (mode === "instruments") {
      // "PAMPA ENERGIA S,A, ESCRIT, 1 - PAMP /457" · "SCHRODER RENTA PLUS - Clase A - schrod rplus a"
      const parts = line.split(" - ");
      if (parts.length < 2) continue;
      const ticker = parts.at(-1)!.replace(/\s*\/\d+\s*$/, "").replace(/\.\s+/g, ".").replace(/\s+/g, " ").trim();
      section = { kind: "instrument", ticker, name: parts.slice(0, -1).join(" - ").trim() };
    }
  }
  flush();
  return { rows, broken, balances };
}

const boletoNumber = (t: string) => t.match(/^Boleto \/ (\d+) \//)?.[1] ?? null;
const liqNumber = (t: string) => t.match(/^Liquidaci[oó]n de (?:Suscripci[oó]n|Rescate) \/ (\d+) \//)?.[1] ?? null;
/** "Dividendo en efectivo / BYMA Dividendo en efectivo BYMA" → BYMA (lo que sigue a la primera barra). */
const afterSlash = (t: string) => t.match(/^[^/]+?\s\/\s*([A-Za-z0-9.]+)/)?.[1] ?? null;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Estado de cuenta completo de Inviu (el "voucher"). Trae, por fecha de liquidación, el libro de caja
 * en pesos y en dólares (con cantidades y precios de cada boleto) y el libro de cada instrumento
 * (suscripciones y rescates de fondos con cuotapartes, dividendos en acciones, amortizaciones,
 * transferencias entre cuentas). Los movimientos salen del libro de caja; del libro de instrumentos
 * se toma lo que la caja no tiene (cantidades de fondos, entradas y salidas en especie).
 */
export function readInviuStatement(text: string, fileName: string): ParsedDocument | null {
  if (!isInviuStatement(text)) return null;
  const { rows, broken, balances } = statementRows(text);
  const cash = rows.filter((r) => r.section.kind === "cash");
  const inst = rows.filter((r) => r.section.kind === "instrument");
  if (!cash.length && !inst.length) return null;
  const tx: Transaction[] = [];
  const warnings: string[] = [];
  const unknown = new Set<string>();
  const cur = (r: SRow): "ARS" | "USD" => (r.section.kind === "cash" ? r.section.currency : /\/ U\$S$/.test(r.text) ? "USD" : "ARS");
  const mk = (r: SRow, type: Transaction["type"], symbol: string | null, amount: number | null, description: string, extra: Partial<Transaction> = {}): Transaction =>
    ({ date: r.date, type, symbol, quantity: null, price: null, fees: null, amount, currency: cur(r), description, ...extra });

  // Libro de instrumentos: cuotapartes por número de liquidación y unidades amortizadas por ticker+fecha.
  const units = new Map<string, { quantity: number; price: number | null }>();
  const amortized = new Map<string, number>();
  /** Ticker del libro por número de boleto: el boleto a veces usa otro código (TXO7 en la caja, TZXO7 en el libro). */
  const ledgerTicker = new Map<string, string>();
  for (const r of inst) {
    if (r.section.kind !== "instrument") continue;
    const bn = boletoNumber(r.text);
    if (bn) ledgerTicker.set(bn, r.section.ticker);
    const n = liqNumber(r.text);
    if (n && r.quantity != null) units.set(n, { quantity: Math.abs(r.quantity), price: r.price });
    if (/^Amortizaci[oó]n \//.test(r.text) && r.quantity != null && r.section.kind === "instrument") {
      const k = `${r.section.ticker}|${r.date}`;
      amortized.set(k, (amortized.get(k) ?? 0) + Math.abs(r.quantity));
    }
  }

  // Cauciones colocadoras: APCOLCON (sale la plata) y APCOLFUT (vuelve con interés), por fecha de concertación y moneda.
  const placements = cash.filter((r) => /^Boleto \/ \d+ \/ APCOLCON \//.test(r.text) && r.net != null);
  const expirations = cash.filter((r) => /^Boleto \/ \d+ \/ APCOLFUT \//.test(r.text) && r.net != null);
  const usedPl = new Set<SRow>();
  const byMonth = new Map<string, { date: string; currency: "ARS" | "USD"; total: number; n: number }>();
  for (const e of expirations) {
    const p = placements.find((x) => !usedPl.has(x) && x.date === e.date && cur(x) === cur(e));
    if (!p) continue;
    usedPl.add(p);
    const interest = e.net! + p.net!;
    if (interest <= 0.004) continue;
    const key = `${e.settle.slice(0, 7)}|${cur(e)}`;
    const c = byMonth.get(key) ?? { date: e.settle, currency: cur(e), total: 0, n: 0 };
    byMonth.set(key, { date: e.settle > c.date ? e.settle : c.date, currency: cur(e), total: c.total + interest, n: c.n + 1 });
  }
  for (const m of byMonth.values()) {
    tx.push({ date: m.date, type: "interest", symbol: null, quantity: null, price: null, fees: null, amount: r2(m.total), currency: m.currency, description: `Intereses de cauciones colocadoras · ${m.n} ${m.n === 1 ? "colocación" : "colocaciones"} del mes` });
  }

  const seenBoleto = new Set<string>();
  for (const r of cash) {
    const t = r.text;
    const a = r.net;
    if (/^(Bloqueo|Desbloqueo) Monetario/.test(t)) continue;
    if (/^Boleto \/ \d+ \/ APCOL(CON|FUT) \//.test(t)) continue;
    if (a == null) { warnings.push(`No se pudo leer el importe de un movimiento del ${r.date.slice(8, 10)}/${r.date.slice(5, 7)}/${r.date.slice(0, 4)}.`); continue; }
    const fees = r.gross != null ? r2(Math.abs(Math.abs(r.gross) - Math.abs(a))) : null;
    const bm = t.match(/^Boleto \/ (\d+) \/ (CPRA|VENTA|LIPCOMPRA|LIPVENTA) \/ \d+ \/ ([^/]+?) \//);
    if (bm) {
      seenBoleto.add(bm[1]);
      const qty = r.quantity != null ? Math.abs(r.quantity) : null;
      const buy = /COMPRA|CPRA/.test(bm[2]);
      tx.push(mk(r, buy ? "buy" : "sell", ledgerTicker.get(bm[1]) ?? bm[3].trim(), buy ? -Math.abs(a) : Math.abs(a), t.replace(/ \/ (\$|U\$S)$/, ""), { quantity: qty, price: r.price || (qty ? r2(Math.abs(r.gross ?? a) / qty) : null), fees }));
      continue;
    }
    const lm = t.match(/^Liquidaci[oó]n de (Suscripci[oó]n|Rescate) \/ (\d+) \/ (.+?)(?: Liquidaci[oó]n de|$)/);
    if (lm) {
      const sub = /^Suscripci/.test(lm[1]);
      const symbol = lm[3].replace(/\.\s+/g, ".").replace(/\s+/g, " ").trim();
      const u = units.get(lm[2]);
      tx.push(mk(r, sub ? "buy" : "sell", symbol, sub ? -Math.abs(a) : Math.abs(a), `Liquidación de ${sub ? "Suscripción" : "Rescate"} / ${lm[2]} / ${symbol}`, { quantity: u?.quantity ?? null, price: u?.price ?? (u?.quantity ? r2(Math.abs(a) / u.quantity) : null) }));
      continue;
    }
    if (/^Recibo de Cobro|^Acreditaci[oó]n de Cheque/.test(t)) { tx.push(mk(r, "deposit", null, Math.abs(a), t.split(" Recibo de Cobro")[0].trim())); continue; }
    if (/^Comprobante de Pago/.test(t)) { tx.push(mk(r, "withdrawal", null, -Math.abs(a), t.split(" Comprobante de Pago")[0].trim())); continue; }
    if (/^Movimiento Manual \/ Rendimiento diario/.test(t)) { tx.push(mk(r, "interest", null, a, "Rendimiento diario del saldo")); continue; }
    if (/^Movimiento Manual \/ Rendimiento/.test(t)) { tx.push(mk(r, "interest", null, a, "Rendimiento del saldo")); continue; }
    if (/^Dividendo en efectivo \//.test(t)) { tx.push(mk(r, a >= 0 ? "dividend" : "fee", afterSlash(t), a, a >= 0 ? `Dividendo en efectivo / ${afterSlash(t)}` : `Gastos sobre dividendo / ${afterSlash(t)}`)); continue; }
    if (/^Renta \//.test(t)) { tx.push(mk(r, a >= 0 ? "interest" : "fee", afterSlash(t), a, a >= 0 ? `Renta / ${afterSlash(t)}` : `Gastos sobre renta / ${afterSlash(t)}`)); continue; }
    if (/^Interest payment/.test(t)) {
      const sym = t.match(/\/ ([A-Za-z0-9.]+)/)?.[1] ?? null;
      tx.push(mk(r, a >= 0 ? "interest" : "fee", sym, a, a >= 0 ? `Renta / ${sym}` : `Gastos sobre renta / ${sym}`));
      continue;
    }
    if (/^Amortizaci[oó]n \//.test(t)) {
      const sym = afterSlash(t);
      const qty = sym ? amortized.get(`${sym}|${r.date}`) : undefined;
      if (qty && a > 0) { amortized.delete(`${sym}|${r.date}`); tx.push(mk(r, "sell", sym, a, `Amortización / ${sym} (vencimiento)`, { quantity: qty, price: r2(a / qty) })); }
      else tx.push(mk(r, a >= 0 ? "capital_return" : "fee", sym, a, `Amortización / ${sym}`));
      continue;
    }
    if (/^Acreencia \//.test(t)) { tx.push(mk(r, a >= 0 ? "dividend" : "fee", afterSlash(t), a, `Acreencia / ${afterSlash(t)}`)); continue; }
    if (/^Split\b/.test(t)) { const sym = t.match(/\/ ([A-Za-z0-9.]+)/)?.[1] ?? null; tx.push(mk(r, a >= 0 ? "dividend" : "fee", sym, a, `Pago por reorganización / ${sym}`)); continue; }
    if (/Retenci[oó]n Impositiva/.test(t)) { const sym = t.match(/Retenci[oó]n Impositiva ([A-Za-z0-9.]+)/)?.[1] ?? null; tx.push(mk(r, a <= 0 ? "tax" : "capital_return", sym, a, sym ? `Retención impositiva / ${sym}` : "Retención impositiva")); continue; }
    if (/traspaso|devoluci/i.test(t)) { tx.push(mk(r, a >= 0 ? "deposit" : "withdrawal", null, a, t)); continue; }
    unknown.add(t.split(" / ")[0].slice(0, 40));
    tx.push(mk(r, "other", null, a, t));
  }

  // Libro de instrumentos: lo que no pasa por la caja.
  for (const r of inst) {
    if (r.section.kind !== "instrument") continue;
    const t = r.text;
    const ticker = r.section.ticker;
    const q = r.quantity;
    const bn = boletoNumber(t);
    if (bn) {
      // Un boleto que la caja no tiene (liquidó fuera del período consultado).
      const bm = t.match(/^Boleto \/ \d+ \/ (CPRA|VENTA|LIPCOMPRA|LIPVENTA) \//);
      if (seenBoleto.has(bn) || !bm || q == null) continue;
      seenBoleto.add(bn);
      const buy = /COMPRA|CPRA/.test(bm[1]);
      const a = r.net ?? r.gross;
      tx.push(mk(r, buy ? "buy" : "sell", ticker, a == null ? null : buy ? -Math.abs(a) : Math.abs(a), t.replace(/ \/ (\$|U\$S)$/, ""), { quantity: Math.abs(q), price: r.price }));
      continue;
    }
    if (q == null || q === 0) continue;
    if (/Dividendo en acciones/.test(t) && q > 0) {
      const source = t.match(/Dividendo en acciones (?:\/ )?([A-Za-z0-9.]+)/)?.[1] ?? ticker;
      if (source === ticker) tx.push(mk(r, "split", ticker, 0, `Dividendo en acciones / ${ticker}`, { quantity: q }));
      else tx.push(mk(r, "transfer_in", ticker, null, `Distribución de acciones de ${source}: ${ticker} (dividendo en acciones)`, { quantity: q, price: null }));
      continue;
    }
    if (/^Transferencia Externa \(Cr[eé]dito\)/.test(t)) { tx.push(mk(r, "transfer_in", ticker, null, `Transferencia recibida de otra cuenta / ${ticker} (valuada al precio del día)`, { quantity: Math.abs(q), price: r.price })); continue; }
    if (/^Transferencia Externa \(D[eé]bito\)/.test(t)) { tx.push(mk(r, "transfer_out", ticker, null, `Transferencia enviada a otra cuenta / ${ticker}`, { quantity: Math.abs(q), price: r.price })); continue; }
    if (/^Split \//.test(t) && q > 0) { tx.push(mk(r, "transfer_in", ticker, null, `Reorganización: ${ticker} recibido por ${afterSlash(t) ?? "canje"} (valuado al precio del día)`, { quantity: q, price: r.price })); continue; }
    if (/^Reducci[oó]n de capital/.test(t) && q < 0) { tx.push(mk(r, "transfer_out", ticker, null, `Reorganización: ${ticker} canjeado`, { quantity: Math.abs(q), price: r.price })); continue; }
  }
  // Amortizaciones en el libro del instrumento sin cobro en la caja: la tenencia igual termina.
  for (const [k, qty] of amortized) {
    const [sym, date] = k.split("|");
    tx.push({ date, type: "transfer_out", symbol: sym, quantity: qty, price: null, fees: null, amount: null, currency: "ARS", description: `Amortización / ${sym} (sin cobro en el período)` });
  }

  // Control: lo que queda según los movimientos leídos tiene que coincidir con los saldos del propio estado de cuenta.
  const SIGN: Partial<Record<Transaction["type"], 1 | -1>> = { buy: 1, transfer_in: 1, split: 1, sell: -1, transfer_out: -1 };
  const qty = new Map<string, number>();
  const cashSum = new Map<string, number>();
  for (const t of tx) {
    if (SIGN[t.type] && t.symbol && t.quantity) qty.set(t.symbol, (qty.get(t.symbol) ?? 0) + SIGN[t.type]! * t.quantity);
    if (t.amount) cashSum.set(t.currency ?? "ARS", (cashSum.get(t.currency ?? "ARS") ?? 0) + t.amount);
  }
  const offQty = [...balances].filter(([k, v]) => !k.startsWith("cash|") && Math.abs((qty.get(k) ?? 0) - v) > 0.01).map(([k]) => k);
  if (offQty.length) warnings.push(`La cantidad que queda de ${offQty.join(", ")} no coincide con el saldo del estado de cuenta: revisá esos movimientos.`);
  for (const c of ["ARS", "USD"] as const) {
    const v = balances.get(`cash|${c}`);
    if (v != null && Math.abs((cashSum.get(c) ?? 0) - v) > 1) warnings.push(`El efectivo en ${c === "ARS" ? "pesos" : "dólares"} según los movimientos leídos difiere del saldo del estado de cuenta.`);
  }
  if (unknown.size) warnings.push(`Movimientos de un tipo que no conocemos, cargados como "otros": ${[...unknown].join(", ")}. Revisalos en Movimientos.`);
  if (broken) warnings.push(`${broken} ${broken === 1 ? "fila no se pudo leer" : "filas no se pudieron leer"} del estado de cuenta.`);
  const account = text.match(/Cuenta comitente:\s*(\d+)/)?.[1] ?? null;
  const asOf = tx.reduce((m, t) => (t.date > m ? t.date : m), "");
  const data: CanonicalImport = { platform: "Inviu", accountName: account ? `Comitente ${account}` : null, currency: "ARS", asOf: asOf || null, holdings: [], transactions: tx, cash: null, fx: null };
  return { fileName, kind: "transactions", method: "tabular", data, warnings };
}

/* ───────────── Estado de cuenta en Excel ("Reporte de cuenta corriente") ───────────── */

const esNum = (n: number) => n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 10, useGrouping: true });
const cellText = (c: unknown): string => {
  if (c == null) return "";
  if (c instanceof Date) return `${c.getUTCDate()}/${c.getUTCMonth() + 1}/${c.getUTCFullYear()}`;
  if (typeof c === "number") return esNum(c);
  return String(c).trim();
};
const numText = (c: unknown): string => {
  if (typeof c === "number") return esNum(c);
  const s = cellText(c);
  if (!s || s === "-") return "-";
  const n = parseNumber(s, /,\d+$/.test(s) ? "," : ".");
  return n == null ? "-" : esNum(n);
};

/**
 * La versión Excel del estado de cuenta de Inviu ("Reporte de cuenta corriente", botón Excel)
 * trae las mismas secciones y columnas que el PDF. Se pasa a las mismas líneas de texto y se
 * lee con el mismo lector, así ambos formatos dan exactamente el mismo resultado.
 */
export function readInviuStatementSheets(sheets: { name: string; rows: unknown[][] }[], fileName: string): ParsedDocument | null {
  for (const s of sheets) {
    const rows = s.rows;
    const flat = rows.slice(0, 12).map((r) => (r ?? []).map(cellText).join(" ")).join("\n");
    if (!/Reporte de cuenta corriente/i.test(flat) || !/Cuenta comitente/i.test(flat)) continue;
    const account = rows.slice(0, 12).flatMap((r) => { const i = (r ?? []).findIndex((c) => /Cuenta comitente/i.test(cellText(c))); return i >= 0 ? [(r ?? []).slice(i + 1).map(cellText).find(Boolean) ?? ""] : []; })[0] ?? "";
    const lines = [`Cuenta comitente: ${account}`, "Fecha de Concertación Fecha de Liquidación Descripción Tipo de Operación Ticker Cantidad VN Precio Importe Bruto Importe Neto Saldo"];
    for (const r of rows) {
      const c = (r ?? []).slice(0, 10);
      const first = cellText(c[0]);
      if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(first)) {
        const [desc, tipo, ticker] = [cellText(c[2]), cellText(c[3]) || "-", cellText(c[4]) || "-"];
        lines.push([first, cellText(c[1]), desc, tipo, ticker, ...[5, 6, 7, 8, 9].map((i) => numText(c[i]))].join(" "));
      } else if (first === "-" && /^Saldo al /.test(cellText(c[2]))) {
        lines.push(`- - ${cellText(c[2])} - - - - - - ${numText(c[9])}`);
      } else if (first && c.slice(1).every((x) => cellText(x) === "")) {
        lines.push(first); // título de sección o de instrumento
      }
    }
    const doc = readInviuStatement(lines.join("\n"), fileName);
    if (doc) return doc;
  }
  return null;
}
