import "server-only";
/**
 * Carga de documentos en dos pasos:
 *  1. analyze(): lee los archivos, guarda los originales y devuelve lo que
 *     encontró más las dudas de la reconciliación. No toca la cartera.
 *  2. confirm(): con las decisiones del usuario, guarda el corte y los
 *     movimientos. Las dudas se recalculan acá, no se confía en el navegador.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { mergeDocuments, parseDocument, type UploadedFile } from "./import/pipeline";
import { txKey } from "./keys";
import { CanonicalImportSchema, HistoryPointSchema, type CanonicalImport, type HistoryPoint, type ParsedDocument, type Transaction } from "./model";
import { convertImport, foreignCurrencies } from "./fx";
import { rateFunction } from "./fxRates";
import { benchmarkValue, buildState, netContributions, value } from "./portfolio";
import { getCloses } from "./prices";
import { cashAdjustment, reconcile, splitTransaction, type PreviousState } from "./reconcile";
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

export async function analyze(db: SupabaseClient, userId: string, portfolioId: string, files: UploadedFile[]) {
  const docs = [];
  for (const f of files) {
    const parsed = await parseDocument(f).catch((e: Error) => ({
      fileName: f.name, kind: "unknown" as const, method: "ai" as const, data: CanonicalImportSchema.parse({}), warnings: [e.message],
    }));
    const safeName = f.name.replace(/[^\w.\-]+/g, "_").slice(-120);
    const path = `${userId}/${portfolioId}/${crypto.randomUUID()}-${safeName}`;
    const up = await db.storage.from("documents").upload(path, f.buffer, { contentType: f.type || "application/octet-stream" });
    const { data: row } = await db.from("documents").insert({
      portfolio_id: portfolioId, file_name: f.name, storage_path: up.error ? null : path, mime: f.type, kind: parsed.kind,
      method: parsed.method, status: parsed.kind === "unknown" ? "failed" : "parsed", warnings: parsed.warnings,
    }).select("id").single();
    docs.push({ ...parsed, id: row?.id as string | undefined });
  }
  const usable = docs.filter((d) => d.kind !== "unknown");
  await toBaseCurrency(db, portfolioId, usable);
  const batch = mergeDocuments(usable);
  const history = usable.flatMap((d) => d.history ?? []);
  const { prev, keys } = await previousState(db, portfolioId);
  const rec = reconcile(prev, keys, batch);
  return {
    documents: docs.map((d) => ({ id: d.id, fileName: d.fileName, kind: d.kind, method: d.method, warnings: d.warnings, holdings: d.data.holdings.length, transactions: d.data.transactions.length, asOf: d.data.asOf ?? null })),
    batch,
    history,
    reconciliation: rec,
    previousAsOf: prev?.asOf ?? null,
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
  const rec = reconcile(prev, keys, batch);
  const asOf = batch.asOf;

  const extra: Transaction[] = [];
  for (const i of rec.issues) {
    if ((i.kind === "split" || i.kind === "reverse_split") && input.decisions.acceptSplits.includes(i.symbol) && asOf) extra.push(splitTransaction(i, asOf));
    if (i.kind === "cash_gap" && input.decisions.recordCashGap && asOf) extra.push(cashAdjustment(i, asOf));
  }
  const toInsert = [...rec.newTransactions, ...extra];
  if (toInsert.length) {
    const rows = toInsert.map((t) => ({
      portfolio_id: portfolioId, date: t.date, type: t.type, symbol: t.symbol ?? null, quantity: t.quantity ?? null, price: t.price ?? null,
      fees: t.fees ?? null, amount: t.amount ?? null, currency: t.currency ?? null, description: t.description ?? null,
      dedupe_key: txKey(t) + (t.type === "split" || t.description?.startsWith("Ajuste de efectivo") ? "|conf" : ""),
      document_id: input.documentIds[0] ?? null,
    }));
    const { error } = await db.from("transactions").upsert(rows, { onConflict: "portfolio_id,dedupe_key", ignoreDuplicates: true });
    if (error) throw new Error("No se pudieron guardar los movimientos: " + error.message);
  }
  const allTx = [...existing, ...toInsert];

  // Corte con tenencias (si el documento las trae).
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
      const closes = await getCloses(benchmarkSymbol, [...flows.map((t) => t.date), asOf]);
      bench = benchmarkValue(flows, (d) => closes[d] ?? null, closes[asOf] ?? null);
    }
    await db.from("snapshots").delete().eq("portfolio_id", portfolioId).eq("as_of", asOf);
    const { data: snap, error } = await db.from("snapshots").insert({
      portfolio_id: portfolioId, as_of: asOf, cash: st.cash, total_value: total,
      net_contributions: contributions || null, benchmark_value: bench, source: "document",
    }).select("id").single();
    if (error || !snap) throw new Error("No se pudo guardar el corte: " + error?.message);
    const { error: hErr } = await db.from("holdings").insert(holdings.map((h) => ({
      snapshot_id: snap.id, portfolio_id: portfolioId, symbol: h.symbol, name: h.name ?? null, asset_type: h.assetType,
      quantity: h.quantity, price: h.price ?? null, market_value: h.marketValue ?? null, cost_basis: h.costBasis ?? null, currency: h.currency ?? null,
    })));
    if (hErr) throw new Error("No se pudieron guardar las tenencias: " + hErr.message);
  }

  // Historial de migraciones: cortes sin detalle, solo si no hay uno de documento esa fecha.
  if (input.history.length) await saveHistory(db, portfolioId, input.history, allTx, benchmarkSymbol);

  if (input.documentIds.length) await db.from("documents").update({ status: "confirmed" }).in("id", input.documentIds);
  if (batch.platform) await db.from("portfolios").update({ platform: batch.platform }).eq("id", portfolioId).is("platform", null);
  return { saved: toInsert.length, snapshot: Boolean(batch.holdings.length && asOf) };
}

async function saveHistory(db: SupabaseClient, portfolioId: string, history: HistoryPoint[], txs: Transaction[], benchmarkSymbol: string) {
  const { data: existing } = await db.from("snapshots").select("as_of").eq("portfolio_id", portfolioId);
  const taken = new Set((existing ?? []).map((r) => r.as_of as string));
  const points = history.filter((h) => !taken.has(h.asOf));
  if (!points.length) return;
  const flows = txs.filter((t) => t.type === "deposit" || t.type === "withdrawal");
  const closes = await getCloses(benchmarkSymbol, [...flows.map((t) => t.date), ...points.map((p) => p.asOf)]);
  const { error } = await db.from("snapshots").insert(points.map((p) => ({
    portfolio_id: portfolioId, as_of: p.asOf, cash: p.cash ?? 0, total_value: p.total, source: "import",
    net_contributions: netContributions(txs, p.asOf) || null,
    benchmark_value: benchmarkValue(flows.filter((t) => t.date <= p.asOf), (d) => closes[d] ?? null, closes[p.asOf] ?? null),
  })));
  if (error) throw new Error("No se pudo guardar el historial: " + error.message);
}
