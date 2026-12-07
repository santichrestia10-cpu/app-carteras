import "server-only";
/**
 * Carga de documentos en dos pasos:
 *  1. analyze(): lee los archivos, guarda los originales y devuelve lo que
 *     encontró más las dudas de la reconciliación. No toca la cartera.
 *  2. confirm(): con las decisiones del usuario, guarda el corte y los
 *     movimientos. Las dudas se recalculan acá, no se confía en el navegador.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { mergeDocuments, parseDocument, PARSER_VERSION } from "./import/pipeline";
import { PendingRead, type AiResult, type PartStore } from "./import/ai";
import { matchesPortfolio, splitByAccount } from "./import/accounts";
import { txKey } from "./keys";
import { CanonicalImportSchema, HistoryPointSchema, type CanonicalImport, type DocumentKind, type HistoryPoint, type ParsedDocument, type Transaction } from "./model";
import { convertImport, foreignCurrencies } from "./fx";
import { rateFunction } from "./fxRates";
import { benchmarkValue, buildState, netContributions, value } from "./portfolio";
import { getCloses } from "./prices";
import { cashAdjustment, reconcile, splitTransaction, storedCount, storedKey, type PreviousState } from "./reconcile";
import { dropMirroredCash, normalizeWallet } from "./import/wallet";
import { fillReportGaps, type KnownBalance } from "./import/mercadoPago";
import { dropCurrencyMisreads } from "./import/dedupe";
import { settle } from "./import/settle";
import { toHolding, toTx } from "./data";
import { z } from "zod";

export const MAX_FILE_BYTES = 15 * 1024 * 1024;

async function previousState(db: SupabaseClient, portfolioId: string): Promise<{ prev: PreviousState | null; keys: Set<string>; txs: Transaction[] }> {
  const { data: snap } = await db.from("snapshots").select("id, as_of, cash").eq("portfolio_id", portfolioId).neq("source", "import").order("as_of", { ascending: false }).limit(1).maybeSingle();
  const { data: txRows } = await db.from("transactions").select("id, date, type, symbol, quantity, price, fees, amount, currency, description, dedupe_key").eq("portfolio_id", portfolioId);
  const keys = new Set<string>((txRows ?? []).map((r) => r.dedupe_key as string));
  const txs = (txRows ?? []).map((r) => toTx(r));
  txs.forEach((t) => keys.add(txKey(t)));
  if (!snap) return { prev: null, keys, txs };
  const { data: hs } = await db.from("holdings").select("symbol, name, asset_type, quantity, price, market_value, cost_basis, currency").eq("snapshot_id", snap.id);
  const holdings = (hs ?? []).map(toHolding);
  // El estado "esperado" incluye los movimientos ya guardados después de ese corte.
  const st = buildState({ asOf: snap.as_of, holdings }, txs);
  const latestTx = txs.filter((t) => t.date > snap.as_of).map((t) => t.date).sort().at(-1);
  return {
    prev: {
      asOf: latestTx ?? snap.as_of,
      cash: st.cash,
      holdings: st.positions.map((p) => ({ symbol: p.symbol, name: p.name, assetType: p.assetType, quantity: p.quantity, costBasis: p.costBasis })),
    },
    keys,
    txs,
  };
}

const safeName = (name: string) => name.normalize("NFD").replace(/[^\w.\-]+/g, "_").slice(-100) || "archivo";

async function sha256(buffer: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface DocSummary {
  id: string;
  fileName: string;
  kind: DocumentKind;
  method: "tabular" | "ai";
  warnings: string[];
  /** Motivo por el que no se pudo leer (y qué hacer). */
  failed: string | null;
  holdings: number;
  transactions: number;
  asOf: string | null;
  /** Ya se había leído antes este mismo archivo: no hizo falta leerlo de nuevo. */
  cached: boolean;
}

function summarize(id: string, d: ParsedDocument, cached: boolean, extra: string[] = []): DocSummary {
  return {
    id, fileName: d.fileName, kind: d.kind, method: d.method, warnings: [...extra, ...d.warnings], failed: d.failed ?? null,
    holdings: d.data.holdings.filter((h) => h.assetType !== "cash").length, transactions: d.data.transactions.length, asOf: d.data.asOf ?? null, cached,
  };
}

type DocRow = { id: string; file_name: string; parsed: ParsedDocument | null; status: string; created_at: string };

/** Busca una lectura ya hecha del mismo archivo (mismo contenido y misma versión de los lectores). */
async function findCached(db: SupabaseClient, portfolioId: string, hash: string): Promise<DocRow | null> {
  const { data } = await db.from("documents").select("id, file_name, parsed, status, created_at")
    .eq("portfolio_id", portfolioId).eq("hash", hash).eq("parser_version", PARSER_VERSION).neq("kind", "unknown").not("parsed", "is", null)
    .order("created_at", { ascending: false }).limit(1);
  return (data?.[0] as DocRow | undefined) ?? null;
}

/** Saldos de reportes de período ya confirmados en la cartera (sin contar los de esta carga). */
async function knownBalances(db: SupabaseClient, portfolioId: string, exclude: string[]): Promise<KnownBalance[]> {
  const { data } = await db.from("documents").select("id, parsed").eq("portfolio_id", portfolioId).eq("status", "confirmed");
  return (data ?? []).flatMap((r) => {
    const p = (r.parsed as ParsedDocument | null)?.period;
    return p && !exclude.includes(r.id as string) ? [{ end: p.end, balance: p.balance }] : [];
  });
}

/** Aviso para un archivo que ya se había cargado y confirmado antes. */
function alreadyLoaded(row: DocRow): string[] {
  if (row.status !== "confirmed") return [];
  const f = row.created_at.slice(0, 10).split("-").reverse().join("/");
  return [`Ya habías cargado este mismo archivo el ${f}: lo que ya está guardado no se duplica.`];
}

function fromCache(row: DocRow, name: string): DocSummary {
  const d = row.parsed!;
  return summarize(row.id, { ...d, fileName: name || d.fileName }, true, alreadyLoaded(row));
}

export interface FileRef {
  name: string;
  type?: string | null;
  /** SHA-256 del contenido, calculado en el navegador (sirve para no volver a leer un archivo ya leído). */
  hash?: string | null;
  /** Dónde lo dejó el navegador en el almacenamiento privado. */
  path?: string | null;
  /** Contenido, cuando llega directo en el pedido. */
  buffer?: ArrayBuffer;
  /** Leerlo de nuevo aunque ya haya una lectura guardada. */
  force?: boolean;
  /** Hasta cuándo (Date.now()) puede empezar partes nuevas una lectura por etapas. */
  deadline?: number;
}

/**
 * Lee un archivo de la carga. Tres casos:
 *  - ya se leyó antes (mismo contenido): devuelve esa lectura al instante;
 *  - no llegó el contenido todavía: responde dónde subirlo;
 *  - llegó (directo o por el almacenamiento): lo lee, lo guarda y devuelve el resumen.
 */
export type ReadPending = { pending: true; done: number; total: number; path: string | null };

export async function readFile(db: SupabaseClient, userId: string, portfolioId: string, ref: FileRef): Promise<DocSummary | { need: true; uploadPath: string } | ReadPending> {
  if (!ref.force && ref.hash && /^[a-f0-9]{64}$/.test(ref.hash)) {
    const hit = await findCached(db, portfolioId, ref.hash);
    if (hit) return fromCache(hit, ref.name);
  }
  const prefix = `${userId}/${portfolioId}/`;
  let buffer = ref.buffer;
  let storagePath: string | null = null;
  if (!buffer && ref.path) {
    if (!ref.path.startsWith(prefix) || ref.path.includes("..")) throw new Error("Ubicación del archivo inválida.");
    const { data, error } = await db.storage.from("documents").download(ref.path);
    if (error || !data) throw new Error("No se encontró el archivo subido. Probá de nuevo.");
    buffer = await data.arrayBuffer();
    storagePath = ref.path;
  }
  if (!buffer) return { need: true, uploadPath: `${prefix}${crypto.randomUUID().slice(0, 13)}-${safeName(ref.name)}` };
  if (buffer.byteLength > MAX_FILE_BYTES) throw new Error(`${ref.name} supera los 15 MB.`);

  const hash = await sha256(buffer);
  if (!ref.force && hash !== ref.hash) {
    const hit = await findCached(db, portfolioId, hash);
    if (hit) return fromCache(hit, ref.name);
  }
  if (!storagePath) {
    // Llegó directo: se guarda el original antes de leer, así una lectura por etapas puede seguir después.
    const path = `${prefix}${crypto.randomUUID().slice(0, 13)}-${safeName(ref.name)}`;
    const up = await db.storage.from("documents").upload(path, buffer, { contentType: ref.type || "application/octet-stream" });
    if (!up.error) storagePath = path;
  }
  // Documentos largos: cada parte leída se guarda; si no alcanza el tiempo, se sigue en el próximo pedido.
  const partKey = `${hash}|${PARSER_VERSION}`;
  const store: PartStore = {
    async get(total) {
      const { data } = await db.from("read_parts").select("idx, result").eq("owner", userId).eq("key", partKey).eq("total", total);
      return new Map((data ?? []).map((r) => [r.idx as number, r.result as AiResult]));
    },
    async set(idx, total, result) {
      await db.from("read_parts").upsert({ owner: userId, key: partKey, idx, total, result });
    },
  };
  let parsed: ParsedDocument;
  try {
    parsed = await parseDocument({ name: ref.name, type: ref.type, buffer }, { store, deadline: ref.deadline });
  } catch (e) {
    if (e instanceof PendingRead) return { pending: true, done: e.done, total: e.total, path: storagePath };
    throw e;
  }
  // Terminó: las partes guardadas ya no hacen falta (la consulta recién se ejecuta al esperarla).
  await db.from("read_parts").delete().eq("owner", userId).eq("key", partKey);
  const { data: row, error } = await db.from("documents").insert({
    portfolio_id: portfolioId, file_name: ref.name.slice(0, 250), storage_path: storagePath, mime: ref.type ?? null, kind: parsed.kind, method: parsed.method,
    status: parsed.kind === "unknown" ? "failed" : "parsed", warnings: parsed.warnings, hash, parsed, parser_version: PARSER_VERSION, size_bytes: buffer.byteLength,
  }).select("id").single();
  if (error || !row) throw new Error("No se pudo registrar el archivo. Probá de nuevo.");
  return summarize(row.id as string, parsed, false);
}

/**
 * Combina los archivos ya leídos de una carga: pasa todo a la moneda de la
 * cartera, une tenencias, costos y movimientos, y los compara con lo guardado.
 * No toca la cartera.
 */
export async function combine(db: SupabaseClient, portfolioId: string, documentIds: string[]) {
  const { data: rows } = await db.from("documents").select("id, file_name, parsed, status, created_at").eq("portfolio_id", portfolioId).in("id", documentIds);
  const byId = new Map((rows ?? []).map((r) => [r.id as string, r as DocRow]));
  const docs: (ParsedDocument & { id: string })[] = [];
  for (const id of documentIds) {
    const row = byId.get(id);
    if (!row?.parsed || row.parsed.kind === "unknown") continue;
    // Copia propia: la conversión de moneda modifica el documento.
    const d = structuredClone(row.parsed);
    const data = CanonicalImportSchema.safeParse(d.data);
    if (!data.success) continue;
    docs.push({ ...d, data: data.data, id });
  }
  // Reportes de billetera cortados (Mercado Pago): se cierran con el saldo del período anterior,
  // incluidos los reportes de cargas anteriores (para no volver a sumar lo que ya está en la cartera).
  const gapNotes = docs.some((d) => d.period) ? fillReportGaps(docs, await knownBalances(db, portfolioId, documentIds)) : [];
  // Un movimiento en pesos leído como dólares en una captura (y repetido en el estado de cuenta).
  const misreadNotes = dropCurrencyMisreads(docs);
  // Billeteras (todo en un fondo): se llevan a una sola forma antes de convertir y combinar.
  dropMirroredCash(docs);
  const wallet = normalizeWallet(docs);
  await toBaseCurrency(db, portfolioId, docs);
  const batch = mergeDocuments(docs);
  const history = docs.flatMap((d) => d.history ?? []);
  const { prev, keys, txs: stored } = await previousState(db, portfolioId);
  const { data: pf } = await db.from("portfolios").select("platform").eq("id", portfolioId).maybeSingle();
  const { rec, notes: settleNotes } = settle({ batch, wallet, prev, keys, stored, history, platform: (pf?.platform as string | null) ?? null });
  const notes = [...misreadNotes, ...gapNotes, ...settleNotes];
  // Valor con los movimientos posteriores al corte ya aplicados (el corte puede ser viejo).
  const lastTx = batch.asOf ? batch.transactions.filter((t) => t.date > batch.asOf!).map((t) => t.date).sort().at(-1) : undefined;
  const projected = batch.holdings.length && batch.asOf && lastTx
    ? { asOf: lastTx, total: value(buildState({ asOf: batch.asOf, holdings: batch.holdings }, batch.transactions), {}).total }
    : null;
  const { data: lastSnap } = await db.from("snapshots").select("as_of, total_value").eq("portfolio_id", portfolioId).not("total_value", "is", null).order("as_of", { ascending: false }).limit(1).maybeSingle();
  const total = batch.holdings.length ? value(buildState({ asOf: batch.asOf ?? "", holdings: batch.holdings }, []), {}).total : null;
  // ¿Se mezclaron archivos de cuentas distintas, o son de otra cartera?
  const accounts = splitByAccount(docs).map((g) => ({ documentIds: g.indexes.map((i) => docs[i].id), files: g.files, symbols: g.symbols, platform: g.platform, asOf: g.asOf }));
  const held = batch.holdings.filter((h) => h.assetType !== "cash").map((h) => h.symbol);
  const incoming = held.length ? held : batch.transactions.flatMap((t) => (t.symbol && (t.type === "buy" || t.type === "sell") ? [t.symbol] : []));
  const known = [...(prev?.holdings ?? []).filter((h) => h.assetType !== "cash").map((h) => h.symbol), ...stored.flatMap((t) => (t.symbol ? [t.symbol] : []))];
  return {
    accounts,
    /** Nada de lo que se carga coincide con lo que la cartera ya tiene. */
    otherPortfolio: !matchesPortfolio(incoming, known),
    documents: docs.map((d) => summarize(d.id, d, false, alreadyLoaded(byId.get(d.id)!))),
    batch,
    history,
    reconciliation: rec,
    previousAsOf: prev?.asOf ?? null,
    /** Valor de lo que se va a guardar y del último corte, para detectar un archivo de otra cuenta. */
    total,
    projected,
    wallet: wallet ? { symbol: wallet.symbol } : null,
    /** Ajustes que hizo la app sola y que conviene que el usuario sepa. */
    notes,
    previous: lastSnap ? { asOf: lastSnap.as_of as string, total: Number(lastSnap.total_value) } : null,
  };
}

/**
 * Pasa cada documento a la moneda base de la cartera (ej. pesos a dólar MEP).
 * Se hace antes de combinar para que los movimientos repetidos se reconozcan.
 */
async function toBaseCurrency(db: SupabaseClient, portfolioId: string, docs: ParsedDocument[]) {
  const { data: p } = await db.from("portfolios").select("base_currency").eq("id", portfolioId).maybeSingle();
  const base = (p?.base_currency as string | undefined) ?? "USD";
  const currencies = [...new Set(docs.flatMap((d) => foreignCurrencies(d.data, base)))];
  if (!currencies.length) return;
  const docRates = Object.assign({}, ...docs.map((d) => d.data.fx ?? {})) as Record<string, number>;
  const asOf = docs.map((d) => d.data.asOf).filter(Boolean).sort().at(-1) ?? null;
  const rate = await rateFunction(currencies, docRates, asOf);
  const f = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 2 });
  for (const d of docs) {
    if (!foreignCurrencies(d.data, base).length) continue;
    const res = convertImport(d.data, base, rate);
    d.data = res.data;
    const cur = [...new Set([...res.used.map((u) => u.currency), ...foreignCurrencies({ ...res.data, currency: "" }, base)])];
    const ref = res.used[0] ?? (d.data.asOf ? { currency: cur[0], rate: rate(cur[0], d.data.asOf), date: d.data.asOf } : null);
    const label = cur.includes("ARS") ? "al dólar MEP de cada fecha" : "al tipo de cambio de cada fecha";
    d.warnings = [
      `Montos en ${cur.join(", ")} pasados a ${base} ${label}${ref?.rate ? ` (${f(ref.rate)} el ${ref.date?.split("-").reverse().join("/")})` : ""}. El monto original queda en cada movimiento.`,
      ...(res.missing ? [`${res.missing} monto(s) no se pudieron convertir por falta de tipo de cambio: revisalos.`] : []),
      ...d.warnings,
    ];
  }
}

export const ConfirmInput = z.object({
  documentIds: z.array(z.string().uuid()).default([]),
  /** Tipos de documento de la carga (holdings, gains…). */
  kinds: z.array(z.string()).default([]),
  batch: CanonicalImportSchema,
  history: z.array(HistoryPointSchema).default([]),
  decisions: z.object({
    acceptSplits: z.array(z.string()).default([]),
    recordCashGap: z.boolean().default(false),
  }).default({ acceptSplits: [], recordCashGap: false }),
});

export async function confirm(db: SupabaseClient, portfolioId: string, input: z.infer<typeof ConfirmInput>, benchmarkSymbol: string) {
  const batch: CanonicalImport = input.batch;
  const { prev, keys, txs: existing } = await previousState(db, portfolioId);
  const rec = reconcile(prev, keys, batch, existing);
  const asOf = batch.asOf;
  if (batch.holdings.length && !asOf) throw new Error("Falta la fecha del corte.");
  if (asOf && asOf > new Date(Date.now() + 86400_000).toISOString().slice(0, 10)) throw new Error("La fecha del corte no puede ser futura.");

  const extra: Transaction[] = [];
  for (const i of rec.issues) {
    if ((i.kind === "split" || i.kind === "reverse_split") && input.decisions.acceptSplits.includes(i.symbol) && asOf) extra.push(splitTransaction(i, asOf));
    if (i.kind === "cash_gap" && input.decisions.recordCashGap && asOf) extra.push(cashAdjustment(i, asOf));
  }
  const toInsert = [...rec.newTransactions, ...extra];
  // Dos movimientos idénticos el mismo día llevan clave distinta ("#2") para que se guarden los dos.
  const nth = new Map<string, number>();
  const txRows = toInsert.map((t) => {
    const base = txKey(t) + (t.type === "split" || t.description?.startsWith("Ajuste de efectivo") ? "|conf" : "");
    const n = (nth.get(base) ?? storedCount(keys, base)) + 1;
    nth.set(base, n);
    return {
      date: t.date, type: t.type, symbol: t.symbol ?? null, quantity: t.quantity ?? null, price: t.price ?? null,
      fees: t.fees ?? null, amount: t.amount ?? null, currency: t.currency ?? null, description: t.description ?? null,
      dedupe_key: storedKey(base, n),
      document_id: input.documentIds[0] ?? null,
    };
  });
  const allTx = [...existing, ...toInsert];

  // Corte con tenencias (si el documento las trae).
  let snapshot: { as_of: string; cash: number; total_value: number; net_contributions: number | null; benchmark_value: number | null } | null = null;
  let holdingRows: Record<string, unknown>[] = [];
  if (batch.holdings.length && asOf) {
    let holdings = batch.holdings;
    const { data: same } = await db.from("snapshots").select("id").eq("portfolio_id", portfolioId).eq("as_of", asOf).eq("source", "document").maybeSingle();
    const onlyCosts = input.kinds.length > 0 && input.kinds.every((k) => k === "gains" || k === "transactions");
    if (same && onlyCosts) {
      // Un archivo de costos/lotes completa el corte que ya hay ese día, no lo reemplaza:
      // conserva tipo de activo, nombre, precio y la liquidez del documento de tenencias.
      const { data: hs } = await db.from("holdings").select("symbol, name, asset_type, quantity, price, market_value, cost_basis, currency").eq("snapshot_id", same.id);
      const current = (hs ?? []).map(toHolding);
      const bySym = new Map(current.map((h) => [h.symbol, h]));
      for (const h of batch.holdings) {
        if (h.assetType === "cash") continue;
        const cur = bySym.get(h.symbol);
        if (!cur) { current.push(h); continue; }
        if (h.costBasis != null) cur.costBasis = h.costBasis;
        cur.name = cur.name ?? h.name;
        cur.price = cur.price ?? h.price;
        cur.marketValue = cur.marketValue ?? h.marketValue;
        if (cur.assetType === "other" && h.assetType !== "other") cur.assetType = h.assetType;
      }
      holdings = current;
    }
    const st = buildState({ asOf, holdings }, []);
    const total = value(st, {}).total;
    const contributions = netContributions(allTx, asOf);
    let bench: number | null = null;
    const flows = allTx.filter((t) => (t.type === "deposit" || t.type === "withdrawal") && t.date <= asOf);
    if (flows.length) {
      // El índice de referencia es un dato accesorio: si el proveedor falla, el corte se guarda igual.
      try {
        const closes = await getCloses(benchmarkSymbol, [...flows.map((t) => t.date), asOf]);
        bench = benchmarkValue(flows, (d) => closes[d] ?? null, closes[asOf] ?? null);
      } catch { bench = null; }
    }
    snapshot = { as_of: asOf, cash: st.cash, total_value: total, net_contributions: contributions || null, benchmark_value: bench };
    holdingRows = holdings.map((h) => ({
      symbol: h.symbol, name: h.name ?? null, asset_type: h.assetType, quantity: h.quantity, price: h.price ?? null,
      market_value: h.marketValue ?? null, cost_basis: h.costBasis ?? null, currency: h.currency ?? null,
    }));
  }

  // Historial de migraciones: cortes sin detalle, solo en fechas sin corte.
  const historyRows = input.history.length ? await historyPoints(db, portfolioId, input.history, allTx, benchmarkSymbol, asOf) : [];

  // Todo junto en una sola operación de la base: o se guarda completo o no cambia nada.
  const { data, error } = await db.rpc("save_import", {
    p_portfolio: portfolioId, p_transactions: txRows, p_snapshot: snapshot, p_holdings: holdingRows,
    p_history: historyRows, p_document_ids: input.documentIds, p_platform: batch.platform ?? null,
  });
  if (error && (error.code === "PGRST202" || /could not find the function/i.test(error.message))) {
    // La función de guardado todavía no está en la base: se guarda paso a paso, como antes.
    return legacySave(db, portfolioId, txRows, snapshot, holdingRows, historyRows, input.documentIds, batch.platform ?? null);
  }
  if (error) throw new Error("No se pudo guardar. No se cambió nada en la cartera: probá de nuevo. (" + error.message + ")");
  const out = (data ?? {}) as { saved?: number; snapshot?: boolean; history?: number };
  return { saved: out.saved ?? 0, snapshot: Boolean(out.snapshot), history: out.history ?? 0, atomic: true };
}

async function historyPoints(db: SupabaseClient, portfolioId: string, history: HistoryPoint[], txs: Transaction[], benchmarkSymbol: string, skip: string | null | undefined) {
  const { data: existing } = await db.from("snapshots").select("as_of").eq("portfolio_id", portfolioId);
  const taken = new Set((existing ?? []).map((r) => r.as_of as string));
  const points = history.filter((h) => !taken.has(h.asOf) && h.asOf !== skip);
  if (!points.length) return [];
  const flows = txs.filter((t) => t.type === "deposit" || t.type === "withdrawal");
  let closes: Record<string, number> = {};
  try { closes = await getCloses(benchmarkSymbol, [...flows.map((t) => t.date), ...points.map((p) => p.asOf)]); } catch { /* sin índice: se guarda sin comparación */ }
  return points.map((p) => ({
    as_of: p.asOf, cash: p.cash ?? 0, total_value: p.total,
    net_contributions: netContributions(txs, p.asOf) || null,
    benchmark_value: benchmarkValue(flows.filter((t) => t.date <= p.asOf), (d) => closes[d] ?? null, closes[p.asOf] ?? null),
  }));
}

/** Guardado paso a paso (sin transacción). Solo se usa si la base no tiene la función save_import. */
async function legacySave(db: SupabaseClient, portfolioId: string, txRows: Record<string, unknown>[], snapshot: Record<string, unknown> | null,
  holdingRows: Record<string, unknown>[], historyRows: Record<string, unknown>[], documentIds: string[], platform: string | null) {
  if (txRows.length) {
    const { error } = await db.from("transactions").upsert(txRows.map((t) => ({ ...t, portfolio_id: portfolioId })), { onConflict: "portfolio_id,dedupe_key", ignoreDuplicates: true });
    if (error) throw new Error("No se pudieron guardar los movimientos: " + error.message);
  }
  if (snapshot) {
    await db.from("snapshots").delete().eq("portfolio_id", portfolioId).eq("as_of", snapshot.as_of as string);
    const { data: snap, error } = await db.from("snapshots").insert({ ...snapshot, portfolio_id: portfolioId, source: "document" }).select("id").single();
    if (error || !snap) throw new Error("No se pudo guardar el corte: " + error?.message);
    const { error: hErr } = await db.from("holdings").insert(holdingRows.map((h) => ({ ...h, snapshot_id: snap.id, portfolio_id: portfolioId })));
    if (hErr) throw new Error("No se pudieron guardar las tenencias: " + hErr.message);
  }
  if (historyRows.length) {
    const { error } = await db.from("snapshots").upsert(historyRows.map((h) => ({ ...h, portfolio_id: portfolioId, source: "import" })), { onConflict: "portfolio_id,as_of", ignoreDuplicates: true });
    if (error) throw new Error("No se pudo guardar el historial: " + error.message);
  }
  if (documentIds.length) await db.from("documents").update({ status: "confirmed" }).in("id", documentIds);
  if (platform) await db.from("portfolios").update({ platform }).eq("id", portfolioId).is("platform", null);
  return { saved: txRows.length, snapshot: Boolean(snapshot), history: historyRows.length, atomic: false };
}
