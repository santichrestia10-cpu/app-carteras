import "server-only";
/**
 * Lectura de la base y armado de la vista de cada cartera.
 * Todo con el cliente del usuario: la seguridad por fila filtra lo ajeno.
 */
import type { AssetType, Holding, Transaction, TxType } from "./model";
import { benchmarkValue, buildState, netContributions, value, withCashFx, type Quote, type Valuation } from "./portfolio";
import { getArQuotes, getCloses, getCryptoQuotes, getMepChange, getQuotes, isCryptoPlatform, isCryptoPosition, pickCryptoOrStock } from "./prices";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "./supabase/server";
import { isLocalListing, normCurrency } from "./fx";
import { closedPositions } from "./closed";
import { TAX_PROFILES, type TaxProfile } from "./tax";

export interface PortfolioRow {
  id: string;
  name: string;
  platform: string | null;
  base_currency: string;
  benchmark: string;
  created_at: string;
}

export interface SnapshotRow {
  id: string;
  as_of: string;
  cash: number;
  total_value: number | null;
  net_contributions: number | null;
  benchmark_value: number | null;
  source: string;
}

type HoldingRow = { symbol: string; name: string | null; asset_type: string; quantity: number; price: number | null; market_value: number | null; cost_basis: number | null; currency: string | null };
type TxRow = { id: string; date: string; type: string; symbol: string | null; quantity: number | null; price: number | null; fees: number | null; amount: number | null; currency: string | null; description: string | null };

const n = (v: unknown) => (v == null ? null : Number(v));

export function toHolding(r: HoldingRow): Holding {
  return { symbol: r.symbol, name: r.name, assetType: r.asset_type as AssetType, quantity: Number(r.quantity), price: n(r.price), marketValue: n(r.market_value), costBasis: n(r.cost_basis), currency: r.currency };
}

export function toTx(r: TxRow): Transaction & { id: string } {
  return { id: r.id, date: r.date, type: r.type as TxType, symbol: r.symbol, quantity: n(r.quantity), price: n(r.price), fees: n(r.fees), amount: n(r.amount), currency: r.currency, description: r.description };
}

export async function listPortfolios() {
  const supabase = await createClient();
  const { data } = await supabase.from("portfolios").select("id, name, platform, base_currency, benchmark, created_at").order("created_at");
  return (data ?? []) as PortfolioRow[];
}

export interface PortfolioView {
  portfolio: PortfolioRow;
  snapshots: SnapshotRow[];
  lastSnapshot: SnapshotRow | null;
  transactions: (Transaction & { id: string })[];
  valuation: Valuation;
  contributions: number;
  net: number | null;
  netPct: number | null;
  benchmark: { value: number | null; diff: number | null; symbol: string };
  notes: Record<string, string>;
  changeSinceLast: { amount: number; pct: number; date: string } | null;
  daysSinceDocument: number | null;
  hasLivePrices: boolean;
  /** Tenencias del último corte con detalle (ancla para reconstruir la evolución). */
  anchorHoldings: Holding[];
}

/**
 * Arma la vista de una cartera. Por defecto con el cliente del usuario (la seguridad
 * por fila filtra lo ajeno); el revisor de alertas y los links compartidos pasan
 * el cliente de servicio, después de comprobar por su cuenta a quién pertenece.
 */
export async function loadPortfolio(id: string, opts: { benchmark?: boolean; client?: SupabaseClient } = {}): Promise<PortfolioView | null> {
  const supabase = opts.client ?? (await createClient());
  // 1ª ronda, todo en paralelo: cartera, cortes, movimientos, notas, último documento.
  const [{ data: portfolio }, { data: snaps }, { data: txs }, { data: notes }, { data: lastDoc }] = await Promise.all([
    supabase.from("portfolios").select("id, name, platform, base_currency, benchmark, created_at").eq("id", id).maybeSingle(),
    supabase.from("snapshots").select("id, as_of, cash, total_value, net_contributions, benchmark_value, source").eq("portfolio_id", id).order("as_of"),
    supabase.from("transactions").select("id, date, type, symbol, quantity, price, fees, amount, currency, description").eq("portfolio_id", id).order("date"),
    supabase.from("notes").select("symbol, body").eq("portfolio_id", id),
    supabase.from("documents").select("created_at").eq("portfolio_id", id).eq("status", "confirmed").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!portfolio) return null;
  const snapshots = (snaps ?? []).map((s) => ({ ...s, cash: Number(s.cash), total_value: n(s.total_value), net_contributions: n(s.net_contributions), benchmark_value: n(s.benchmark_value) })) as SnapshotRow[];
  const transactions = (txs ?? []).map((r) => toTx(r as TxRow));
  // Las tenencias salen del último corte con detalle (no de los puntos migrados).
  const last = snapshots.filter((s) => s.source !== "import").at(-1) ?? null;

  // 2ª ronda: tenencias del último corte.
  let holdings: Holding[] = [];
  if (last) {
    const { data } = await supabase.from("holdings").select("symbol, name, asset_type, quantity, price, market_value, cost_basis, currency").eq("snapshot_id", last.id);
    holdings = (data ?? []).map((r) => toHolding(r as HoldingRow));
  }
  const state = buildState(last ? { asOf: last.as_of, holdings } : null, transactions);
  const contributions = netContributions(transactions);
  const wantBench = opts.benchmark !== false && Boolean(contributions);
  const flows = transactions.filter((t) => t.type === "deposit" || t.type === "withdrawal");

  // 3ª ronda en paralelo: cotizaciones (incluido el índice) e historial del índice.
  // Lo que cotiza en otra moneda (CEDEARs, bonos en pesos…) se valúa con el precio del
  // documento: el mismo ticker en EE.UU. es otro instrumento (ej. ratio del CEDEAR).
  const quotable = state.positions
    .filter((p) => p.assetType !== "cash" && !isLocalListing(p.currency, portfolio.base_currency) && /^[A-Z0-9.\-]{1,15}$/.test(p.symbol));
  // Las criptos tienen su propia fuente: el mismo ticker en la bolsa es otro instrumento.
  const crypto = quotable.filter((p) => isCryptoPosition(p.assetType, portfolio.platform)).map((p) => p.symbol);
  // En un broker (no un exchange de cripto) un activo marcado como cripto puede ser un ETF que la
  // sigue (IBIT, FBTC): se piden las dos cotizaciones y gana la que se parece al precio del documento.
  const cryptoPlatform = isCryptoPlatform(portfolio.platform);
  const symbols = quotable.filter((p) => (cryptoPlatform ? !crypto.includes(p.symbol) : true) && p.symbol.length <= 12).map((p) => p.symbol);
  // Lo que cotiza en pesos: precio en vivo de BYMA pasado a dólares (solo carteras en USD).
  const arPositions = portfolio.base_currency === "USD"
    ? state.positions.filter((p) => p.assetType !== "cash" && normCurrency(p.currency) === "ARS")
    : [];
  // Pesos en la cuenta (en dólares, al MEP del documento): su valor en dólares cambia con el MEP.
  const arsCash = portfolio.base_currency === "USD"
    ? holdings.filter((h) => h.assetType === "cash" && normCurrency(h.currency) === "ARS").reduce((s, h) => s + (h.marketValue ?? 0), 0)
    : 0;
  const [quotes, closes, arQuotes, cryptoQuotes, mepPct] = await Promise.all([
    getQuotes(wantBench ? [...symbols, portfolio.benchmark] : symbols),
    wantBench ? getCloses(portfolio.benchmark, flows.map((t) => t.date)) : Promise.resolve({} as Record<string, number>),
    getArQuotes(arPositions),
    getCryptoQuotes(crypto),
    arsCash ? getMepChange() : Promise.resolve(null),
  ]);
  // Lo marcado como cripto: en un exchange, solo su cotización cripto (nunca un homónimo de la bolsa);
  // en un broker, la cotización (cripto o bolsa) que se parece al precio del documento.
  const stockQuotes = Object.fromEntries(Object.entries(quotes).filter(([s]) => !crypto.includes(s)));
  const cryptoPicked: Record<string, Quote> = {};
  for (const p of quotable) {
    if (!crypto.includes(p.symbol)) continue;
    const q = pickCryptoOrStock(cryptoQuotes[p.symbol], quotes[p.symbol], p.lastKnownPrice, cryptoPlatform);
    if (q) cryptoPicked[p.symbol] = q;
  }
  const valuation = withCashFx(value(state, { ...stockQuotes, ...arQuotes, ...cryptoPicked }), arsCash, mepPct);
  const net = contributions ? valuation.total - contributions : null;
  const bench = wantBench ? benchmarkValue(flows, (d) => closes[d] ?? null, quotes[portfolio.benchmark]?.price ?? null) : null;

  const prevTotal = snapshots.filter((s) => s.total_value != null).at(-1);
  const changeSinceLast = prevTotal?.total_value
    ? { amount: valuation.total - prevTotal.total_value, pct: (valuation.total - prevTotal.total_value) / prevTotal.total_value, date: prevTotal.as_of }
    : null;
  const refDate = lastDoc?.created_at ?? null;

  return {
    portfolio: portfolio as PortfolioRow,
    snapshots,
    lastSnapshot: last,
    transactions,
    valuation,
    contributions,
    net,
    // Con aportes netos negativos (se retiró más de lo que entró) el porcentaje no dice nada.
    netPct: net != null && contributions != null && contributions > 0 ? net / contributions : null,
    benchmark: { value: bench, diff: bench != null ? valuation.total - bench : null, symbol: portfolio.benchmark },
    notes: Object.fromEntries((notes ?? []).map((x) => [x.symbol, x.body])),
    changeSinceLast,
    daysSinceDocument: refDate ? Math.floor((Date.now() - Date.parse(refDate)) / 86400_000) : null,
    hasLivePrices: valuation.positions.some((p) => p.priceSource === "live"),
    anchorHoldings: holdings,
  };
}

/**
 * Posiciones cerradas de una cartera: necesita las tenencias de todos los cortes (para saber,
 * cuando el broker no informa cantidades, en qué corte dejó de estar cada activo) y los cierres
 * del índice en las fechas de compra y de venta, para comparar.
 */
export async function loadClosed(v: PortfolioView, opts: { client?: SupabaseClient } = {}) {
  const supabase = opts.client ?? (await createClient());
  const snaps = v.snapshots.filter((s) => s.source !== "import");
  const byId = new Map<string, Holding[]>();
  if (snaps.length) {
    const { data } = await supabase.from("holdings").select("snapshot_id, symbol, name, asset_type, quantity, price, market_value, cost_basis, currency").in("snapshot_id", snaps.map((s) => s.id));
    for (const r of data ?? []) {
      const list = byId.get(r.snapshot_id) ?? [];
      list.push(toHolding(r as HoldingRow));
      byId.set(r.snapshot_id, list);
    }
  }
  const snapshots = snaps.map((s) => ({ asOf: s.as_of, holdings: byId.get(s.id) ?? [] }));
  const openSymbols = new Set(v.valuation.positions.map((p) => p.symbol));
  // Primero sin índice, para saber qué fechas hacen falta; después con él.
  const draft = closedPositions({ transactions: v.transactions, snapshots, openSymbols });
  const dates = new Set<string>();
  for (const c of draft.closed) { dates.add(c.end); c.sales.forEach((s) => dates.add(s.since)); }
  for (const t of v.transactions) if (t.symbol && (t.type === "buy" || t.type === "transfer_in")) dates.add(t.date);
  for (const s of snapshots) dates.add(s.asOf);
  const [closes, pref] = await Promise.all([
    dates.size ? getCloses(v.benchmark.symbol, [...dates]) : Promise.resolve({} as Record<string, number>),
    supabase.from("tax_prefs").select("profile").eq("portfolio_id", v.portfolio.id).maybeSingle(),
  ]);
  const result = closedPositions({ transactions: v.transactions, snapshots, openSymbols, benchClose: (d) => closes[d] ?? null });
  // Las posiciones abiertas también aportan tipo y moneda.
  for (const p of v.valuation.positions) if (!result.meta[p.symbol] || result.meta[p.symbol].assetType === "other") result.meta[p.symbol] = { assetType: p.assetType, currency: p.currency ?? null };
  const profile = (TAX_PROFILES as readonly string[]).includes(pref.data?.profile ?? "") ? (pref.data!.profile as TaxProfile) : "persona_ar";
  return { ...result, profile };
}
