"use server";
import { TAX_PROFILES } from "@/lib/tax";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { convertImport, normCurrency } from "@/lib/fx";
import { rateFunction } from "@/lib/fxRates";
import type { Transaction } from "@/lib/model";
import { txKey } from "@/lib/keys";
import { TX_TYPES } from "@/lib/model";
import { createClient, createServiceClient } from "@/lib/supabase/server";

export type FormState = { error?: string; ok?: boolean } | undefined;

export async function signOut() {
  const supabase = await createClient();
  // Solo este dispositivo: por defecto Supabase cierra la sesión en TODOS (celular, compu…).
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

const PortfolioInput = z.object({
  name: z.string().trim().min(1, "Poné un nombre").max(120),
  platform: z.string().trim().max(80).optional(),
  base_currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Moneda inválida"),
  benchmark: z.string().trim().toUpperCase().regex(/^[A-Z0-9.^-]{1,15}$/, "Índice inválido"),
});

export async function createPortfolio(_: FormState, form: FormData): Promise<FormState> {
  const parsed = PortfolioInput.safeParse({
    name: form.get("name"), platform: form.get("platform") || undefined,
    base_currency: form.get("base_currency") || "USD", benchmark: form.get("benchmark") || "SPY",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.from("portfolios").insert(parsed.data).select("id").single();
  if (error) return { error: "No se pudo crear la cartera: " + error.message };
  redirect(`/carteras/${data.id}/cargar`);
}

export async function updatePortfolio(id: string, _: FormState, form: FormData): Promise<FormState> {
  const parsed = PortfolioInput.safeParse({
    name: form.get("name"), platform: form.get("platform") || undefined,
    base_currency: form.get("base_currency") || "USD", benchmark: form.get("benchmark") || "SPY",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("portfolios").update(parsed.data).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/carteras/${id}`, "layout");
  return { ok: true };
}

/** Guarda la plataforma de la cartera (la guía de carga depende de ella). */
export async function setPlatform(id: string, platform: string) {
  const value = platform.trim().slice(0, 80);
  const supabase = await createClient();
  await supabase.from("portfolios").update({ platform: value || null }).eq("id", id);
  revalidatePath(`/carteras/${id}`, "layout");
}

/** Activa o desactiva el reporte mensual por mail del usuario. */
export async function setMonthlyReport(on: boolean): Promise<FormState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Tu sesión venció. Volvé a ingresar." };
  const { error } = await supabase.from("report_prefs").upsert({ owner: user.id, monthly: on, updated_at: new Date().toISOString() });
  if (error) return { error: "No se pudo guardar. Probá de nuevo en un rato." };
  revalidatePath("/cuenta");
  return { ok: true };
}

/** Marca un reporte mensual como visto (deja de aparecer el cartel del Inicio). */
export async function markReportSeen(id: string) {
  const supabase = await createClient();
  // La seguridad por fila solo devuelve el reporte si es del usuario; recién ahí se marca con el cliente de servicio.
  const { data } = await supabase.from("reports").select("id, seen_at").eq("id", id).maybeSingle();
  if (!data || data.seen_at) return;
  await createServiceClient()?.from("reports").update({ seen_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/");
  revalidatePath("/reportes");
}

export async function deletePortfolio(id: string) {
  const supabase = await createClient();
  await supabase.from("portfolios").delete().eq("id", id);
  redirect("/");
}

export async function saveNote(portfolioId: string, symbol: string, body: string) {
  const supabase = await createClient();
  await supabase.from("notes").upsert({ portfolio_id: portfolioId, symbol, body: body.slice(0, 20000), updated_at: new Date().toISOString() }, { onConflict: "portfolio_id,symbol" });
  revalidatePath(`/carteras/${portfolioId}/posiciones`);
}

const TxInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  type: z.enum(TX_TYPES),
  symbol: z.string().trim().toUpperCase().max(30).optional(),
  quantity: z.coerce.number().positive().optional(),
  price: z.coerce.number().nonnegative().optional(),
  fees: z.coerce.number().nonnegative().optional(),
  amount: z.coerce.number().optional(),
  description: z.string().trim().max(500).optional(),
  currency: z.string().trim().max(5).optional(),
});

/** Carga manual de un movimiento (aporte, retiro, compra, venta…). */
export async function addTransaction(portfolioId: string, _: FormState, form: FormData): Promise<FormState> {
  const raw = Object.fromEntries([...form.entries()].filter(([, v]) => v !== ""));
  const parsed = TxInput.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const t = parsed.data;
  let amount = t.amount;
  if (amount == null && t.quantity != null && t.price != null) {
    const gross = t.quantity * t.price;
    if (t.type === "buy") amount = -(gross + (t.fees ?? 0));
    if (t.type === "sell") amount = gross - (t.fees ?? 0);
  }
  if (amount != null) {
    const out = ["buy", "withdrawal", "tax", "fee", "transfer_out"].includes(t.type);
    amount = out ? -Math.abs(amount) : t.type === "split" ? 0 : Math.abs(amount);
  }
  if (["buy", "sell", "split"].includes(t.type) && (!t.symbol || !t.quantity)) return { error: "Indicá el ticker y la cantidad." };
  if (["deposit", "withdrawal", "dividend", "interest", "tax", "fee", "capital_return"].includes(t.type) && amount == null) return { error: "Indicá el monto." };
  let row: Transaction = { ...t, symbol: t.symbol || null, amount: amount ?? null, quantity: t.quantity ?? null, price: t.price ?? null, fees: t.fees ?? null, currency: normCurrency(t.currency) ?? null, description: t.description || "Carga manual" };
  const supabase = await createClient();
  // Si se cargó en otra moneda (ej. pesos), se pasa a la de la cartera al tipo de cambio de ese día.
  const { data: pf } = await supabase.from("portfolios").select("base_currency").eq("id", portfolioId).maybeSingle();
  const base = (pf?.base_currency as string | undefined) ?? "USD";
  if (row.currency && row.currency !== normCurrency(base)) {
    const rate = await rateFunction([row.currency], {}, null);
    const conv = convertImport({ currency: base, asOf: row.date, holdings: [], transactions: [row] }, base, rate);
    if (conv.missing) return { error: `No hay tipo de cambio de ${row.currency} para esa fecha.` };
    row = conv.data.transactions[0];
  }
  const { error } = await supabase.from("transactions").insert({ portfolio_id: portfolioId, ...row, dedupe_key: txKey(row) + "|manual|" + Date.now() });
  if (error) return { error: error.message };
  revalidatePath(`/carteras/${portfolioId}`, "layout");
  return { ok: true };
}

export async function deleteTransaction(portfolioId: string, id: string) {
  const supabase = await createClient();
  await supabase.from("transactions").delete().eq("id", id);
  revalidatePath(`/carteras/${portfolioId}`, "layout");
}

// ---------- Alertas ----------

const AlertInput = z.object({
  kind: z.enum(["price_above", "price_below", "day_move"]),
  symbol: z.string().trim().toUpperCase().max(30).optional(),
  threshold: z.coerce.number().positive("Poné un valor mayor a cero"),
});

export async function createAlert(portfolioId: string, input: { kind: string; symbol?: string; threshold: number | string }): Promise<FormState> {
  const parsed = AlertInput.safeParse({ ...input, threshold: typeof input.threshold === "string" ? input.threshold.replace(/\./g, "").replace(",", ".") : input.threshold });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const a = parsed.data;
  if (a.kind !== "day_move" && !a.symbol) return { error: "Elegí un ticker." };
  const supabase = await createClient();
  const { error } = await supabase.from("alerts").insert({ portfolio_id: portfolioId, kind: a.kind, symbol: a.symbol || null, threshold: a.threshold });
  if (error) return { error: error.message };
  revalidatePath(`/carteras/${portfolioId}/alertas`);
  return { ok: true };
}

export async function setAlertActive(portfolioId: string, id: string, active: boolean) {
  const supabase = await createClient();
  // Al reactivar, se borra el último disparo para que vuelva a avisar.
  await supabase.from("alerts").update({ active, ...(active ? { triggered_at: null } : {}) }).eq("id", id);
  revalidatePath(`/carteras/${portfolioId}/alertas`);
}

export async function deleteAlert(portfolioId: string, id: string) {
  const supabase = await createClient();
  await supabase.from("alerts").delete().eq("id", id);
  revalidatePath(`/carteras/${portfolioId}/alertas`);
}

/** Revisa ya las alertas de esta cartera (además de la revisión automática cada 15 minutos). */
export async function checkAlertsNow(portfolioId: string): Promise<{ fired: number; error?: string }> {
  const supabase = await createClient();
  const { data: p } = await supabase.from("portfolios").select("id").eq("id", portfolioId).maybeSingle();
  if (!p) return { fired: 0, error: "Cartera no encontrada." };
  const { checkAlerts } = await import("@/lib/alertCheck");
  const r = await checkAlerts(portfolioId);
  revalidatePath(`/carteras/${portfolioId}/alertas`);
  return { fired: r.fired };
}

export async function markEventsRead(portfolioId: string) {
  const supabase = await createClient();
  await supabase.from("alert_events").update({ read_at: new Date().toISOString() }).eq("portfolio_id", portfolioId).is("read_at", null);
}

// ---------- Compartir (solo lectura) ----------

export async function createShare(portfolioId: string, label: string): Promise<FormState & { token?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("shares").insert({ portfolio_id: portfolioId, label: label.trim().slice(0, 80) || null }).select("token").single();
  if (error) return { error: error.message };
  revalidatePath(`/carteras/${portfolioId}/ajustes`);
  return { ok: true, token: data.token as string };
}

export async function revokeShare(portfolioId: string, id: string) {
  const supabase = await createClient();
  await supabase.from("shares").update({ revoked_at: new Date().toISOString() }).eq("id", id);
  revalidatePath(`/carteras/${portfolioId}/ajustes`);
}

/** Perfil fiscal de una cartera (para la estimación de impuestos de las posiciones cerradas). */
export async function setTaxProfile(portfolioId: string, profile: string): Promise<FormState> {
  if (!(TAX_PROFILES as readonly string[]).includes(profile)) return { error: "Perfil inválido." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Tu sesión venció. Volvé a ingresar." };
  const { error } = await supabase.from("tax_prefs").upsert({ portfolio_id: portfolioId, owner: user.id, profile, updated_at: new Date().toISOString() });
  if (error) return { error: "No se pudo guardar. Probá de nuevo en un rato." };
  revalidatePath(`/carteras/${portfolioId}/cerradas`);
  return { ok: true };
}

/**
 * Costo de compra de lo que ya se tenía antes del historial cargado (para una posición cerrada
 * sin costo conocido). Se guarda como una transferencia recibida con precio, sin tocar el efectivo.
 */
export async function setOpeningCost(portfolioId: string, input: { symbol: string; date: string; quantity: number; cost: number }): Promise<FormState> {
  const symbol = input.symbol.trim().toUpperCase();
  if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { error: "Faltan el activo o la fecha." };
  if (!(input.quantity > 0) || !(input.cost >= 0)) return { error: "Indicá la cantidad y lo que pagaste en total." };
  const row: Transaction = {
    date: input.date, type: "transfer_in", symbol, quantity: input.quantity, price: input.cost / input.quantity, fees: null, amount: null, currency: null,
    description: "Costo de compra cargado a mano (tenencia anterior al historial)",
  };
  const supabase = await createClient();
  const { error } = await supabase.from("transactions").insert({ portfolio_id: portfolioId, ...row, dedupe_key: txKey(row) + "|manual|" + Date.now() });
  if (error) return { error: "No se pudo guardar. Probá de nuevo en un rato." };
  revalidatePath(`/carteras/${portfolioId}`, "layout");
  return { ok: true };
}
