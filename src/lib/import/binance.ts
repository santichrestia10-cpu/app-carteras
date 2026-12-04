/**
 * Lector propio (sin IA) del "Historial de transacciones" de Binance (CSV o Excel, también dentro
 * del ZIP que entrega Binance). Columnas: User_ID, UTC_Time, Account, Operation, Coin, Change, Remark,
 * o en castellano (ID de usuario, Tiempo, Cuenta, Operación, Moneda, Cambio, Observación), con o sin
 * filas de encabezado arriba (nombre, período…).
 *
 * Es un libro mayor: cada fila es el cambio de saldo de UNA moneda en UNA cuenta (Spot, Funding,
 * Earn…). Una compra son varias filas en el mismo segundo (lo que entra, lo que sale, la comisión).
 *
 * Criterios:
 *  - Las stablecoins (USDT, USDC…) y el dinero fiat (ARS, EUR…) son "efectivo": la cartera los lleva
 *    como liquidez en su moneda (las stablecoins, como dólares).
 *  - Los pases entre cuentas propias de Binance (Spot ↔ Earn ↔ Funding, suscripciones y rescates de
 *    Earn) no cambian nada: se ignoran.
 *  - Compra = entra una cripto y sale efectivo; venta = al revés. Canje entre dos criptos: se registra
 *    como salida de una y entrada de la otra, sin precio (se avisa).
 *  - Intereses y premios de Earn en efectivo son intereses; en cripto, entran como recibidos sin costo.
 *  - Sin saldos: el historial de Binance llega como mucho a un año por descarga. Las tenencias salen
 *    del Estado de cuenta (Account Statement) o de una captura de la billetera.
 */
import type { Holding, ParsedDocument, Transaction } from "../model";
import type { Sheet } from "./readers";

export const STABLE = new Set(["USDT", "USDC", "FDUSD", "BUSD", "TUSD", "DAI", "USDP", "PYUSD", "USD1", "USDE"]);
const FIAT = new Set(["USD", "ARS", "EUR", "BRL", "MXN", "COP", "CLP", "PEN", "UYU", "GBP"]);
const isCash = (c: string) => STABLE.has(c) || FIAT.has(c);
/** Moneda en la que se lleva el efectivo: las stablecoins valen dólares. */
const cashCurrency = (c: string) => (STABLE.has(c) ? "USD" : c);

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const HEADERS: Record<string, string[]> = {
  time: ["utc_time", "utc time", "hora utc", "time", "tiempo", "fecha", "fecha y hora", "hora"],
  account: ["account", "cuenta"],
  operation: ["operation", "operacion"],
  coin: ["coin", "moneda", "activo"],
  change: ["change", "cambio", "monto"],
  remark: ["remark", "observacion", "nota", "comentario"],
};

/** ¿Este conjunto de columnas es el historial de transacciones de Binance? */
function columns(header: unknown[]): Record<keyof typeof HEADERS, number> | null {
  const h = header.map(norm);
  const idx = (k: string) => h.findIndex((c) => HEADERS[k].includes(c));
  const out = { time: idx("time"), account: idx("account"), operation: idx("operation"), coin: idx("coin"), change: idx("change"), remark: idx("remark") };
  return out.time >= 0 && out.operation >= 0 && out.coin >= 0 && out.change >= 0 && (h.includes("user_id") || h.includes("user id") || out.account >= 0) ? out : null;
}

function parseTime(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] ?? "00"}`;
  m = s.match(/^(\d{2})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?/); // 24-05-01 10:22:33
  if (m) return `20${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] ?? "00"}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?/); // 30/06/2021 12:58
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")} ${m[4].padStart(2, "0")}:${m[5]}:${m[6] ?? "00"}`;
  return null;
}
const parseNum = (v: unknown) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "")));

interface Row { time: string; account: string; op: string; coin: string; change: number; remark: string }

// Operaciones por tipo (en minúsculas). Lo que no está en ninguna lista se avisa y no se carga.
const INTERNAL = /transfer between|^transfer_(in|out)$|simple earn .*(subscription|redemption)|staking (purchase|redemption)|eth 2\.0 staking$|savings (purchase|principal redemption)|launchpool (subscription|redemption)|main and funding|funding account|to (spot|funding)|sub-account transfer|collateral|isolated margin (loan|repayment)|^borrow$|repayment/;
const TRADE = /^(buy|sell)$|transaction (buy|spend|sold|revenue|related|fee)|^fee$|binance convert|small assets exchange|large otc|^convert|auto-invest transaction|etf (subscription|redemption)|swap farming/;
const INCOME = /interest|rewards?|distribution|airdrop|cashback|commission|referral|rebate|bonus|mission|launchpool|megadrop|dividend|staking/;
const DEPOSIT = /^deposit$|fiat deposit|p2p|buy crypto|binance pay|^pay|send|receive|card cashback|gift card|red packet|crypto box/;
const WITHDRAW = /^withdraw|fiat withdraw|card spending/;

const seconds = (t: string) => Date.parse(`${t.replace(" ", "T")}Z`) / 1000;
/** Junta filas separadas por hasta 2 segundos (una operación de Convert o de compra). */
function groupByMoment(rows: Row[]): Row[][] {
  const out: Row[][] = [];
  for (const r of [...rows].sort((a, b) => a.time.localeCompare(b.time))) {
    const last = out.at(-1);
    if (last && seconds(r.time) - seconds(last.at(-1)!.time) <= 2) last.push(r);
    else out.push([r]);
  }
  return out;
}

/** Lee el historial si las columnas son las de Binance. */
export function readBinanceLedger(sheets: Sheet[], fileName: string): ParsedDocument | null {
  const rows: Row[] = [];
  let found = false;
  for (const s of sheets) {
    const headerAt = s.rows.findIndex((r) => r && columns(r));
    if (headerAt < 0) continue;
    found = true;
    const c = columns(s.rows[headerAt])!;
    for (const r of s.rows.slice(headerAt + 1)) {
      if (!r) continue;
      const time = parseTime(r[c.time]);
      const change = parseNum(r[c.change]);
      const coin = String(r[c.coin] ?? "").trim().toUpperCase();
      if (!time || !coin || !Number.isFinite(change) || change === 0) continue;
      rows.push({ time, account: String(r[c.account] ?? ""), op: norm(r[c.operation]), coin, change, remark: c.remark >= 0 ? String(r[c.remark] ?? "") : "" });
    }
  }
  if (!found) return null;

  const tx: Transaction[] = [];
  const unknown = new Map<string, number>();
  let swaps = 0, cryptoIn = 0;
  const date = (t: string) => t.slice(0, 10);

  // 1) Operaciones de compra/venta: se juntan las filas que caen en el mismo momento (Binance
  //    Convert anota cada punta con hasta un segundo de diferencia, y a veces en otra cuenta).
  const tradeRows: Row[] = [];
  // Rendimientos: Earn paga todos los días; se suman por moneda y mes (un movimiento por mes).
  const income = new Map<string, { date: string; coin: string; qty: number; n: number }>();
  for (const r of rows) {
    if (INTERNAL.test(r.op)) continue;
    if (TRADE.test(r.op)) { tradeRows.push(r); continue; }
    const d = date(r.time);
    if (INCOME.test(r.op) && r.change > 0) {
      const key = `${r.coin}|${d.slice(0, 7)}`;
      const cur = income.get(key) ?? { date: d, coin: r.coin, qty: 0, n: 0 };
      income.set(key, { date: d > cur.date ? d : cur.date, coin: r.coin, qty: cur.qty + r.change, n: cur.n + 1 });
      continue;
    }
    const inflow = r.change > 0;
    if ((inflow && DEPOSIT.test(r.op)) || (!inflow && (WITHDRAW.test(r.op) || DEPOSIT.test(r.op)))) {
      if (isCash(r.coin)) tx.push({ date: d, type: inflow ? "deposit" : "withdrawal", symbol: null, quantity: null, price: null, amount: r.change, fees: null, currency: cashCurrency(r.coin), description: `${inflow ? "Ingreso" : "Retiro"} de ${r.coin}` });
      else {
        tx.push({ date: d, type: inflow ? "transfer_in" : "transfer_out", symbol: r.coin, quantity: Math.abs(r.change), price: null, amount: inflow ? null : null, fees: null, currency: "USD", description: `${inflow ? "Ingreso" : "Retiro"} de ${r.coin} desde/hacia otra billetera` });
        if (inflow) cryptoIn++;
      }
      continue;
    }
    unknown.set(r.op, (unknown.get(r.op) ?? 0) + 1);
  }

  for (const { coin, qty, date: d, n } of income.values()) {
    const many = n > 1 ? ` · ${n} pagos del mes` : "";
    if (isCash(coin)) tx.push({ date: d, type: "interest", symbol: null, quantity: null, price: null, amount: qty, fees: null, currency: cashCurrency(coin), description: `Rendimiento ${coin} (Binance)${many}` });
    else tx.push({ date: d, type: "transfer_in", symbol: coin, quantity: qty, price: null, amount: 0, fees: null, currency: "USD", description: `Rendimiento en ${coin} (Binance)${many}` });
  }

  for (const g of groupByMoment(tradeRows)) {
    const d = date(g[0].time);
    const isFee = (r: Row) => /fee/.test(r.op);
    // Totales por moneda (las comisiones se descuentan de lo que corresponda).
    const net = new Map<string, number>();
    for (const r of g) net.set(r.coin, (net.get(r.coin) ?? 0) + r.change);
    const got = [...net].filter(([coin, n]) => n > 0 && !g.every((r) => r.coin !== coin || isFee(r)));
    const gave = [...net].filter(([, n]) => n < 0);
    const cryptoGot = got.filter(([c]) => !isCash(c));
    const cryptoGave = gave.filter(([c]) => !isCash(c));
    const cashGot = got.filter(([c]) => isCash(c));
    const cashGave = gave.filter(([c]) => isCash(c));
    const fees = g.filter((r) => isFee(r) && !isCash(r.coin) && !net.has(r.coin));
    if (cryptoGot.length && !cryptoGave.length && cashGave.length) {
      // Compra con efectivo (si pagó en varias monedas efectivas, se suman en la primera).
      const [coin, qty] = cryptoGot[0];
      const [cc, paid] = cashGave[0];
      tx.push({ date: d, type: "buy", symbol: coin, quantity: qty, price: Math.abs(paid) / qty, amount: paid, fees: null, currency: cashCurrency(cc), description: `Compra de ${coin} con ${cc}` });
    } else if (cryptoGave.length && !cryptoGot.length && cashGot.length) {
      const [coin, qty] = cryptoGave[0];
      const [cc, got_] = cashGot[0];
      tx.push({ date: d, type: "sell", symbol: coin, quantity: Math.abs(qty), price: got_ / Math.abs(qty), amount: got_, fees: null, currency: cashCurrency(cc), description: `Venta de ${coin} por ${cc}` });
    } else if (cryptoGot.length && cryptoGave.length) {
      // Canje entre criptos: sin precio en dólares en el archivo.
      for (const [coin, qty] of cryptoGave) tx.push({ date: d, type: "transfer_out", symbol: coin, quantity: Math.abs(qty), price: null, amount: null, fees: null, currency: "USD", description: `Canje de ${coin} por ${cryptoGot.map(([c]) => c).join(", ")}` });
      for (const [coin, qty] of cryptoGot) tx.push({ date: d, type: "transfer_in", symbol: coin, quantity: qty, price: null, amount: null, fees: null, currency: "USD", description: `Canje: ${coin} recibido` });
      swaps++;
    }
    // Efectivo por efectivo (USDT ↔ USDC, ARS → USDT) no cambia la cartera. Comisiones en otra cripto (BNB):
    for (const f of fees) tx.push({ date: d, type: "transfer_out", symbol: f.coin, quantity: Math.abs(f.change), price: null, amount: null, fees: null, currency: "USD", description: `Comisión pagada en ${f.coin}` });
  }

  const warnings: string[] = [];
  if (swaps) warnings.push(`${swaps} canje${swaps === 1 ? "" : "s"} entre criptomonedas: el archivo no trae su valor en dólares, así que se cargan como salida de una y entrada de la otra (el costo de la que entra queda en cero).`);
  if (cryptoIn) warnings.push(`${cryptoIn} ingreso${cryptoIn === 1 ? "" : "s"} de cripto desde otra billetera: se cargan sin costo (el archivo no dice cuánto pagaste).`);
  if (unknown.size) warnings.push(`Operaciones que no se cargaron: ${[...unknown].map(([op, n]) => `${op} (${n})`).join(", ")}.`);
  if (!tx.length) return null;
  const dates = tx.map((t) => t.date).sort();
  return {
    fileName, kind: "transactions", method: "tabular",
    data: { platform: "Binance", accountName: null, currency: "USD", asOf: dates.at(-1) ?? null, holdings: [], transactions: tx, cash: null, fx: null },
    warnings,
  };
}

const MONTHS: Record<string, string> = { january: "01", february: "02", march: "03", april: "04", may: "05", june: "06", july: "07", august: "08", september: "09", october: "10", november: "11", december: "12" };
const usd = (s: string) => Number(s.replace(/[$,\s]/g, ""));

/** ¿Es el "Estado de cuenta" (Account Statement) en PDF de Binance? */
export function isBinanceStatement(text: string): boolean {
  return /ACCOUNT STATEMENT/.test(text) && /binance/i.test(text) && /Crypto Holdings \(As of/i.test(text);
}

/**
 * Lector propio del Estado de cuenta de Binance (PDF). Toma la sección "Crypto Holdings", que trae
 * TODOS los activos (el resumen de la primera hoja solo muestra los 10 principales), y usa como
 * fecha del corte el cierre del período (no el día en que se emitió el reporte).
 */
export function readBinanceStatement(text: string, fileName: string): ParsedDocument | null {
  if (!isBinanceStatement(text)) return null;
  const asOfM = text.match(/Crypto Holdings \(As of (\w+) (\d{1,2}), (\d{4})\)/i);
  const month = asOfM && MONTHS[asOfM[1].toLowerCase()];
  if (!asOfM || !month) return null;
  const asOf = `${asOfM[3]}-${month}-${asOfM[2].padStart(2, "0")}`;
  const start = text.search(/Crypto Holdings \(As of/i);
  const end = text.slice(start).search(/Stock Holdings \(As of|Alpha Holdings \(As of/i);
  const lines = text.slice(start, end > 0 ? start + end : undefined).split("\n").map((l) => l.trim()).filter(Boolean);
  // Cada activo: una línea con el símbolo y otra con "Nombre $precio $cambio cantidad cambio $valor $cambio".
  const ROW = /^(.*?)\s*\$(-?[\d,]+\.?\d*) \$(-?[\d,]+\.?\d*) (-?[\d.]+) (-?[\d.]+) \$(-?[\d,]+\.?\d*) \$(-?[\d,]+\.?\d*)$/;
  const holdings: Holding[] = [];
  for (let i = 1; i < lines.length; i++) {
    const m = lines[i].match(ROW);
    const symbol = lines[i - 1];
    if (!m || !/^[A-Z0-9]{1,15}$/.test(symbol)) continue;
    const quantity = Number(m[4]);
    if (!quantity) continue;
    const price = usd(m[2]);
    const cash = STABLE.has(symbol);
    holdings.push({
      symbol, name: m[1] || symbol, assetType: cash ? "cash" : "crypto", quantity,
      price: cash ? 1 : price, marketValue: cash ? quantity : quantity * price, costBasis: null, currency: "USD",
    });
  }
  if (!holdings.length) return null;
  const warnings: string[] = [];
  const total = text.match(/Total Account Value(?: \(Net of Debt\))?:?\s*([\d,]+\.\d+) USD/);
  const sum = holdings.reduce((a, h) => a + (h.marketValue ?? 0), 0);
  if (total && Math.abs(sum - usd(total[1])) > Math.max(1, usd(total[1]) * 0.01)) {
    warnings.push(`Las tenencias suman US$ ${sum.toFixed(2)} y el estado de cuenta informa US$ ${usd(total[1]).toFixed(2)}: puede faltar algún activo (por ejemplo, de Futuros u Opciones).`);
  }
  return {
    fileName, kind: "holdings", method: "tabular",
    data: { platform: "Binance", accountName: null, currency: "USD", asOf, holdings, transactions: [], cash: null, fx: null },
    warnings,
  };
}
