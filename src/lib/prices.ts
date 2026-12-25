import "server-only";
/**
 * Cotizaciones en vivo e historial de cierres, con caché en la base para no
 * gastar el cupo gratuito de las APIs. Proveedores:
 *  - Finnhub (FINNHUB_API_KEY): cotización en vivo de acciones/ETF de EE.UU.
 *  - Twelve Data (TWELVEDATA_API_KEY): cotización e historial diario (para
 *    comparar con el índice de referencia).
 * Si no hay ninguno configurado, se usan los precios de los documentos.
 */
import type { Quote } from "./portfolio";
import { unstable_cache } from "next/cache";
import { createServiceClient } from "./supabase/server";

const FRESH_MINUTES = 15;
/** Un símbolo sin cotización (bono, fondo, cripto sin par) se vuelve a probar recién a las 6 horas. */
const NONE_MINUTES = 360;
const isFresh = (r: { price: number | string; fetched_at: string }) =>
  Date.now() - new Date(r.fetched_at).getTime() < (Number(r.price) > 0 ? FRESH_MINUTES : NONE_MINUTES) * 60_000;

/**
 * Guarda lo traído y también lo que no tuvo cotización (precio 0): antes se volvía a pedir al
 * proveedor en cada visita, y en carteras con bonos o fondos eso era lo que más demoraba.
 */
async function saveQuotes(db: NonNullable<ReturnType<typeof createServiceClient>>, asked: string[], fresh: Record<string, Quote>, key: (s: string) => string) {
  if (!asked.length) return;
  const now = new Date().toISOString();
  await db.from("quotes").upsert(asked.map((s) => {
    const q = fresh[s];
    return { symbol: key(s), price: q?.price ?? 0, change_pct: q?.changePct ?? null, fetched_at: now };
  }));
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function finnhubQuote(symbol: string): Promise<Quote | null> {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) return null;
  const d = (await fetchJson(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${key}`)) as { c?: number; dp?: number; t?: number };
  if (!d.c) return null;
  return { price: d.c, changePct: d.dp != null ? d.dp / 100 : null, asOf: d.t ? new Date(d.t * 1000).toISOString() : null };
}

async function twelveQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const key = process.env.TWELVEDATA_API_KEY;
  if (!key || !symbols.length) return {};
  const d = (await fetchJson(`https://api.twelvedata.com/quote?symbol=${symbols.map(encodeURIComponent).join(",")}&apikey=${key}`)) as Record<string, unknown>;
  const list: [string, Record<string, string>][] = symbols.length === 1 ? [[symbols[0], d as Record<string, string>]] : (Object.entries(d) as [string, Record<string, string>][]);
  const out: Record<string, Quote> = {};
  for (const [sym, q] of list) {
    const price = Number(q?.close);
    if (!Number.isFinite(price) || price <= 0) continue;
    out[sym] = { price, changePct: q.percent_change != null ? Number(q.percent_change) / 100 : null, asOf: q.datetime ?? null };
  }
  return out;
}

export function pricesConfigured(): boolean {
  return Boolean(process.env.FINNHUB_API_KEY || process.env.TWELVEDATA_API_KEY);
}

/** Cotizaciones actuales; usa la caché si tiene menos de 15 minutos. */
export async function getQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const unique = [...new Set(symbols.filter(Boolean))];
  if (!unique.length) return {};
  const db = createServiceClient();
  const out: Record<string, Quote> = {};
  let stale = unique;
  if (db) {
    const { data } = await db.from("quotes").select("symbol, price, change_pct, fetched_at").in("symbol", unique);
    for (const r of data ?? []) {
      if (Number(r.price) > 0) out[r.symbol] = { price: Number(r.price), changePct: r.change_pct == null ? null : Number(r.change_pct), asOf: r.fetched_at };
    }
    stale = unique.filter((s) => !data?.some((r) => r.symbol === s && isFresh(r)));
  }
  if (!stale.length || !pricesConfigured()) return out;

  const fresh: Record<string, Quote> = {};
  // Solo se marca "sin cotización" lo que el proveedor contestó (no lo que falló por la red).
  const answered = new Set<string>();
  try {
    if (process.env.FINNHUB_API_KEY) {
      const results = await Promise.allSettled(stale.slice(0, 50).map((s) => finnhubQuote(s)));
      results.forEach((r, i) => { if (r.status === "fulfilled") { answered.add(stale[i]); if (r.value) fresh[stale[i]] = r.value; } });
    }
    const missing = stale.filter((s) => !fresh[s]);
    if (missing.length && process.env.TWELVEDATA_API_KEY) Object.assign(fresh, await twelveQuotes(missing.slice(0, 8)));
  } catch {
    // Si el proveedor falla, quedan los precios de la caché o de los documentos.
  }
  Object.assign(out, fresh);
  if (db) await saveQuotes(db, [...new Set([...answered, ...Object.keys(fresh)])], fresh, (s) => s);
  return out;
}

/**
 * Cierre diario de un símbolo en cada fecha pedida (si la fecha no operó,
 * el último cierre anterior). Guarda lo que trae para la próxima vez.
 */
export async function getCloses(symbol: string, dates: string[]): Promise<Record<string, number>> {
  const wanted = [...new Set(dates)].sort();
  if (!wanted.length) return {};
  const db = createServiceClient();
  const first = wanted[0];
  const start = new Date(Date.parse(first) - 10 * 86400_000).toISOString().slice(0, 10);
  let rows: { date: string; close: number }[] = [];
  if (db) {
    const { data } = await db.from("price_history").select("date, close").eq("symbol", symbol).gte("date", start).order("date");
    rows = (data ?? []).map((r) => ({ date: r.date, close: Number(r.close) }));
  }
  const lookup = () => {
    const out: Record<string, number> = {};
    for (const d of wanted) {
      const prev = rows.filter((r) => r.date <= d).at(-1);
      if (prev && Date.parse(d) - Date.parse(prev.date) <= 7 * 86400_000) out[d] = prev.close;
    }
    return out;
  };
  let out = lookup();
  const key = process.env.TWELVEDATA_API_KEY;
  if (Object.keys(out).length === wanted.length || !key) return out;
  try {
    const d = (await fetchJson(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&start_date=${start}&outputsize=5000&apikey=${key}`)) as { values?: { datetime: string; close: string }[] };
    const fetched = (d.values ?? []).map((v) => ({ date: v.datetime.slice(0, 10), close: Number(v.close) })).filter((v) => v.close > 0);
    if (fetched.length) {
      rows = fetched.sort((a, b) => a.date.localeCompare(b.date));
      if (db) await db.from("price_history").upsert(fetched.map((r) => ({ symbol, ...r })));
      out = lookup();
    }
  } catch {
    // Sin historial: la comparación con el índice queda sin calcular.
  }
  return out;
}

export type Series = { date: string; close: number }[];

type Db = NonNullable<ReturnType<typeof createServiceClient>>;
/**
 * Cierres guardados de varios símbolos: una consulta por símbolo, todas en paralelo (la API
 * devuelve hasta 1000 filas por vez; antes se paginaba todo junto, una página tras otra).
 */
async function readHistory(db: Db, symbols: string[], start: string, to: string): Promise<Record<string, Series>> {
  const out: Record<string, Series> = {};
  await Promise.all(symbols.map(async (sym) => {
    const rows: Series = [];
    for (let offset = 0; ; offset += 1000) {
      const { data } = await db.from("price_history").select("date, close").eq("symbol", sym).gte("date", start).lte("date", to).order("date").range(offset, offset + 999);
      (data ?? []).forEach((r) => rows.push({ date: r.date, close: Number(r.close) }));
      if (!data || data.length < 1000) break;
    }
    out[sym] = rows;
  }));
  return out;
}

/**
 * Historial de Twelve Data, guardado 12 horas en la caché de Next: un símbolo que el proveedor
 * no tiene (bonos, fondos) ya no se vuelve a pedir en cada visita. El límite por minuto (429)
 * tira error, y los errores no se guardan.
 */
const twelveSeries = unstable_cache(async (sym: string, start: string, to: string): Promise<Series> => {
  const d = (await fetchJson(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(sym)}&interval=1day&start_date=${start}&end_date=${to}&outputsize=5000&apikey=${process.env.TWELVEDATA_API_KEY}`)) as { values?: { datetime: string; close: string }[]; code?: number; status?: string };
  if (d.code === 429) throw new Error("límite de Twelve Data");
  return (d.values ?? []).map((v) => ({ date: v.datetime.slice(0, 10), close: Number(v.close) })).filter((v) => v.close > 0).sort((a, b) => a.date.localeCompare(b.date));
}, ["twelve-series"], { revalidate: 43_200 });

/**
 * Cierres diarios de varios símbolos entre dos fechas, de una sola consulta a
 * la caché. Lo que falta se pide a Twelve Data, como máximo `budget` símbolos
 * por llamada (el plan gratis permite 8 por minuto); el resto queda en `missing`
 * y se completa en la próxima visita.
 */
export async function getSeries(symbols: string[], from: string, to: string, budget = 7): Promise<{ series: Record<string, Series>; missing: string[] }> {
  const unique = [...new Set(symbols)];
  const db = createServiceClient();
  const start = new Date(Date.parse(from) - 10 * 86400_000).toISOString().slice(0, 10);
  const series: Record<string, Series> = Object.fromEntries(unique.map((s) => [s, []]));
  if (db && unique.length) Object.assign(series, await readHistory(db, unique, start, to));
  const DAY = 86400_000;
  const covered = (s: Series) => s.length > 0 && Date.parse(s[0].date) <= Date.parse(from) + 7 * DAY && Date.parse(s[s.length - 1].date) >= Date.parse(to) - 7 * DAY;
  const missing: string[] = [];
  const key = process.env.TWELVEDATA_API_KEY;
  const todo = unique.filter((sym) => !covered(series[sym]));
  const now = key ? todo.slice(0, budget) : [];
  missing.push(...todo.slice(now.length));
  // En paralelo (antes, uno tras otro: cada símbolo sumaba hasta un segundo de espera).
  await Promise.all(now.map(async (sym) => {
    try {
      const rows = await twelveSeries(sym, start, to);
      // Lo que ya estaba en la base no se vuelve a grabar.
      if (rows.length > series[sym].length) {
        series[sym] = rows;
        if (db) await db.from("price_history").upsert(rows.map((r) => ({ symbol: sym, ...r })));
      }
      // Sin datos (símbolo no cubierto por el proveedor): queda vacío y se usa el precio de las operaciones.
    } catch {
      missing.push(sym);
    }
  }));
  return { series, missing };
}

// ---------- Mercado argentino (BYMA) ----------
// Precios de data912.com (públicos, gratuitos, con unos minutos de demora) y
// dólar MEP de dolarapi.com. Se cachean 5 minutos en Next.

const AR_LISTS = ["arg_cedears", "arg_stocks", "arg_bonds", "arg_notes", "arg_corp"];

type ArPrice = { price: number; changePct: number | null; bid?: number | null; ask?: number | null };
async function arPrices(): Promise<Map<string, ArPrice>> {
  const out = new Map<string, ArPrice>();
  const lists = await Promise.all(AR_LISTS.map(async (l) => {
    try {
      const res = await fetch(`https://data912.com/live/${l}`, { next: { revalidate: 300 } });
      return res.ok ? ((await res.json()) as { symbol?: string; c?: number; pct_change?: number; px_bid?: number; px_ask?: number }[]) : [];
    } catch {
      return [];
    }
  }));
  for (const list of lists) for (const r of list) {
    if (r.symbol && r.c && r.c > 0 && !out.has(r.symbol)) out.set(r.symbol, { price: r.c, changePct: r.pct_change != null ? r.pct_change / 100 : null, bid: r.px_bid || null, ask: r.px_ask || null });
  }
  return out;
}

/** Dólar MEP actual (pesos por dólar). */
export async function currentMep(): Promise<number | null> {
  try {
    const res = await fetch("https://dolarapi.com/v1/dolares/bolsa", { next: { revalidate: 300 } });
    if (!res.ok) return null;
    const d = (await res.json()) as { compra?: number; venta?: number };
    const compra = Number(d.compra) || null, venta = Number(d.venta) || null;
    // Con poco volumen (feriados, fin de año) las puntas se abren: el 25/12/2026 dio compra 1.597 y
    // venta 1.928,8. Con una brecha de más de 3 % se usa el punto medio.
    if (compra && venta && venta / compra - 1 > 0.03) return (compra + venta) / 2;
    return venta ?? compra;
  } catch {
    return null;
  }
}

/**
 * Dólar MEP: AL30 en pesos sobre AL30D en dólares, la referencia que muestran los brokers
 * ("Ref. a cotización AL30 24hs" en Inviu). El GD30/GD30D sirve de control: si los dos cocientes
 * coinciden (5 %), se usa el AL30; si no, el que esté más cerca de dolarapi. dolarapi queda solo
 * de respaldo cuando no hay bonos: sus puntas se abren mucho con poco volumen y no son confiables.
 */
export async function mepFrom(prices: Map<string, ArPrice>, reference?: number | null): Promise<{ mep: number | null; changePct: number | null }> {
  const pair = (a: string, d: string) => {
    const ars = prices.get(a), usd = prices.get(d);
    const last = ars && usd && usd.price > 0 ? ars.price / usd.price : null;
    if (last == null || !(last > 50 && last < 1e6)) return null;
    // Inviu usa la punta compradora del bono en pesos sobre la vendedora en dólares (el 25/12/2026:
    // 87.600 / 53,50 = 1.637,38, exacto). Si las puntas faltan o se alejan más de 3 % del último
    // operado, el último operado.
    const book = ars!.bid && usd!.ask ? ars!.bid / usd!.ask : null;
    const ratio = book && Math.abs(book / last - 1) <= 0.03 ? book : last;
    const changePct = ars!.changePct != null && usd!.changePct != null ? (1 + ars!.changePct) / (1 + usd!.changePct) - 1 : null;
    return { mep: ratio, changePct };
  };
  const al = pair("AL30", "AL30D"), gd = pair("GD30", "GD30D");
  if (al && (!gd || Math.abs(al.mep / gd.mep - 1) <= 0.05)) return al;
  const ref = reference === undefined ? await currentMep() : reference;
  if (al && gd) return ref && Math.abs(gd.mep / ref - 1) < Math.abs(al.mep / ref - 1) ? gd : al;
  if (gd) return gd;
  return { mep: ref ?? null, changePct: null };
}

/** Variación del dólar MEP en el día (por ejemplo +0,002 = el dólar subió 0,2 %). */
export async function getMepChange(): Promise<number | null> {
  return (await mepFrom(await arPrices())).changePct;
}

/**
 * Cotizaciones en vivo de lo que cotiza en pesos en BYMA (CEDEARs, acciones,
 * bonos, letras, ON), pasadas a dólares al MEP. Los bonos cotizan cada 100 de
 * valor nominal: la escala se elige comparando con el precio del documento, y
 * si no se parece (otro instrumento con el mismo ticker) no se usa.
 * La variación del día es en dólares: la del precio en pesos y la del MEP juntas,
 * como la muestran los brokers.
 */
export async function getArQuotes(positions: { symbol: string; lastKnownPrice: number | null }[]): Promise<Record<string, Quote>> {
  if (!positions.length) return {};
  const prices = await arPrices();
  const { mep, changePct: mepPct } = await mepFrom(prices);
  if (!mep) return {};
  const out: Record<string, Quote> = {};
  for (const p of positions) {
    const q = prices.get(p.symbol);
    if (!q) continue;
    let usd = q.price / mep;
    if (p.lastKnownPrice) {
      const best = [1, 0.01].map((f) => usd * f).sort((a, b) => Math.abs(Math.log(a / p.lastKnownPrice!)) - Math.abs(Math.log(b / p.lastKnownPrice!)))[0];
      if (best / p.lastKnownPrice < 0.5 || best / p.lastKnownPrice > 2) continue;
      usd = best;
    }
    out[p.symbol] = { price: usd, changePct: usdChange(q.changePct, mepPct), asOf: new Date().toISOString() };
  }
  return out;
}

/** Variación en dólares de algo que cotiza en pesos. */
export function usdChange(arsPct: number | null, mepPct: number | null): number | null {
  if (arsPct == null) return null;
  return mepPct == null ? arsPct : (1 + arsPct) / (1 + mepPct) - 1;
}

// ---------- Criptomonedas ----------
// Las cotizaciones de acciones no sirven para cripto: "BTC" o "ROBO" en la bolsa de EE.UU. son
// otros instrumentos (un fondo, un ETF). Las criptos se valúan con los datos públicos de mercado
// de Binance (data-api.binance.vision: sin clave y sin bloqueo por región), contra USDT.

const CRYPTO_PLATFORM = /binance|cripto|crypto|ripio|buenbit|belo|bybit|okx|kraken|coinbase|bitso|lemon/i;
/** ¿Este símbolo es una criptomoneda? Por el tipo de activo, o porque la cartera es de un exchange. */
/** La plataforma es un exchange o billetera de cripto (ahí un ticker es siempre la moneda, no un homónimo de la bolsa). */
export const isCryptoPlatform = (platform: string | null | undefined) => CRYPTO_PLATFORM.test(platform ?? "");

/**
 * Entre la cotización cripto y la de la bolsa para un mismo ticker, la que se parece al precio
 * del documento (IBIT, el ETF de bitcoin, cuesta US$ 30; un bitcoin, US$ 90.000). Sin precio del
 * documento: la cripto en un exchange de cripto, la de la bolsa en un broker.
 */
export function pickCryptoOrStock(crypto: Quote | undefined, stock: Quote | undefined, documentPrice: number | null, cryptoPlatform: boolean): Quote | undefined {
  if (!crypto || !stock) return crypto ?? (cryptoPlatform ? undefined : stock);
  if (documentPrice && documentPrice > 0) {
    const off = (q: Quote) => Math.abs(Math.log(q.price / documentPrice));
    return off(crypto) <= off(stock) ? crypto : stock;
  }
  return cryptoPlatform ? crypto : stock;
}

export function isCryptoPosition(assetType: string | null | undefined, platform: string | null | undefined): boolean {
  return assetType === "crypto" || CRYPTO_PLATFORM.test(platform ?? "");
}
const cryptoKey = (s: string) => `C:${s}`;
const BINANCE_DATA = "https://data-api.binance.vision/api/v3";

async function binanceTicker(symbol: string): Promise<Quote | null> {
  const d = (await fetchJson(`${BINANCE_DATA}/ticker/24hr?symbol=${encodeURIComponent(symbol)}USDT`)) as { lastPrice?: string; priceChangePercent?: string; closeTime?: number };
  const price = Number(d.lastPrice);
  if (!Number.isFinite(price) || price <= 0) return null;
  return { price, changePct: d.priceChangePercent != null ? Number(d.priceChangePercent) / 100 : null, asOf: d.closeTime ? new Date(d.closeTime).toISOString() : null };
}

/** Cotización actual de criptos en dólares (caché de 15 minutos, como las acciones). */
export async function getCryptoQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const unique = [...new Set(symbols.filter((s) => /^[A-Z0-9]{1,15}$/.test(s)))];
  if (!unique.length) return {};
  const db = createServiceClient();
  const out: Record<string, Quote> = {};
  let stale = unique;
  if (db) {
    const { data } = await db.from("quotes").select("symbol, price, change_pct, fetched_at").in("symbol", unique.map(cryptoKey));
    for (const r of data ?? []) if (Number(r.price) > 0) out[r.symbol.slice(2)] = { price: Number(r.price), changePct: r.change_pct == null ? null : Number(r.change_pct), asOf: r.fetched_at };
    stale = unique.filter((s) => !data?.some((r) => r.symbol === cryptoKey(s) && isFresh(r)));
  }
  if (!stale.length) return out;
  const fresh: Record<string, Quote> = {};
  const results = await Promise.allSettled(stale.slice(0, 60).map((s) => binanceTicker(s)));
  const answered: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") { answered.push(stale[i]); if (r.value) fresh[stale[i]] = r.value; }
    else if (/HTTP 400/.test(String(r.reason))) answered.push(stale[i]); // par inexistente en Binance
  });
  Object.assign(out, fresh);
  if (db) await saveQuotes(db, answered, fresh, cryptoKey);
  return out;
}

/** Velas diarias de Binance (contra USDT), guardadas 6 horas en la caché de Next. */
const binanceKlines = unstable_cache(async (sym: string, start: string, to: string): Promise<Series> => {
  const DAY = 86400_000;
  const rows: Series = [];
  let t = Date.parse(start);
  const end = Date.parse(to) + DAY;
  while (t < end) {
    let k: [number, string, string, string, string][];
    try {
      k = (await fetchJson(`${BINANCE_DATA}/klines?symbol=${encodeURIComponent(sym)}USDT&interval=1d&startTime=${t}&endTime=${end}&limit=1000`)) as typeof k;
    } catch (e) {
      // Par inexistente (400): no hay serie. Otro error: no se guarda y se reintenta.
      if (/HTTP 400/.test(String(e))) break;
      throw e;
    }
    if (!Array.isArray(k) || !k.length) break;
    k.forEach((c) => rows.push({ date: new Date(c[0]).toISOString().slice(0, 10), close: Number(c[4]) }));
    t = k.at(-1)![0] + DAY;
    if (k.length < 1000) break;
  }
  return rows;
}, ["binance-klines"], { revalidate: 21_600 });

/** Cierres diarios de criptos (velas de Binance contra USDT), con caché en price_history. */
export async function getCryptoSeries(symbols: string[], from: string, to: string): Promise<Record<string, Series>> {
  const unique = [...new Set(symbols.filter((s) => /^[A-Z0-9]{1,15}$/.test(s)))];
  const series: Record<string, Series> = Object.fromEntries(unique.map((s) => [s, []]));
  if (!unique.length) return series;
  const db = createServiceClient();
  const DAY = 86400_000;
  const start = new Date(Date.parse(from) - 10 * DAY).toISOString().slice(0, 10);
  if (db) {
    const stored = await readHistory(db, unique.map(cryptoKey), start, to);
    for (const sym of unique) series[sym] = stored[cryptoKey(sym)];
  }
  const covered = (s: Series) => s.length > 0 && Date.parse(s[0].date) <= Date.parse(from) + 7 * DAY && Date.parse(s.at(-1)!.date) >= Date.parse(to) - 3 * DAY;
  await Promise.allSettled(unique.filter((s) => !covered(series[s])).slice(0, 40).map(async (sym) => {
    const rows = await binanceKlines(sym, start, to);
    // Monedas que empezaron a cotizar después (airdrops): la serie ya está completa en la base.
    if (rows.length <= series[sym].length) return;
    series[sym] = rows;
    if (db) await db.from("price_history").upsert(rows.map((r) => ({ symbol: cryptoKey(sym), ...r })));
  }));
  return series;
}
