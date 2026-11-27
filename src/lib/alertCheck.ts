import "server-only";
/** Revisión de alertas: valúa cada cartera con alertas activas y avisa las que se cumplen. */
import { evaluate, type AlertRow } from "./alerts";
import { loadPortfolio } from "./data";
import { sendToUser } from "./push";
import { createServiceClient } from "./supabase/server";

export async function checkAlerts(onlyPortfolio?: string) {
  const db = createServiceClient()!;
  let q = db.from("alerts").select("id, portfolio_id, owner, kind, symbol, threshold, active, triggered_at").eq("active", true);
  if (onlyPortfolio) q = q.eq("portfolio_id", onlyPortfolio);
  const { data } = await q;
  const alerts = (data ?? []).map((a) => ({ ...a, threshold: Number(a.threshold) })) as AlertRow[];
  const byPortfolio = new Map<string, AlertRow[]>();
  alerts.forEach((a) => byPortfolio.set(a.portfolio_id, [...(byPortfolio.get(a.portfolio_id) ?? []), a]));
  let fired = 0, sent = 0;
  for (const [pid, list] of byPortfolio) {
    const v = await loadPortfolio(pid, { benchmark: false, client: db });
    if (!v) continue;
    const res = evaluate(list, {
      currency: v.portfolio.base_currency,
      portfolioName: v.portfolio.name,
      positions: Object.fromEntries(v.valuation.positions.map((p) => [p.symbol, { price: p.priceSource === "live" ? p.price : null, changePct: p.changePct }])),
      total: v.valuation.total,
      dayChange: v.valuation.dayChange,
      dayChangePct: v.valuation.dayChangePct,
    });
    for (const f of res) {
      fired++;
      await db.from("alerts").update({ triggered_at: new Date().toISOString(), last_value: f.value, ...(f.deactivate ? { active: false } : {}) }).eq("id", f.alert.id);
      await db.from("alert_events").insert({ alert_id: f.alert.id, portfolio_id: pid, owner: f.alert.owner, title: f.title, body: f.body });
      sent += await sendToUser(db, f.alert.owner, { title: f.title, body: f.body, url: `/carteras/${pid}/alertas`, tag: f.alert.id });
    }
  }
  return { checked: alerts.length, fired, sent };
}
