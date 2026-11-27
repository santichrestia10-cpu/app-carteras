"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { convertImport, normCurrency } from "@/lib/fx";
import { rateFunction } from "@/lib/fxRates";
import type { Transaction } from "@/lib/model";
import { txKey } from "@/lib/keys";
import { TX_TYPES } from "@/lib/model";
import { createClient } from "@/lib/supabase/server";

export type FormState = { error?: string; ok?: boolean } | undefined;

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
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
