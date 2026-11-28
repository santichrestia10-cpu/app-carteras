import "server-only";
/**
 * Reporte mensual: el día 1 se arma el resumen ejecutivo de todo el patrimonio de cada usuario que lo
 * activó, se guarda (historial para comparar mes contra mes) y se le avisa con una notificación para
 * que lo vea en la app o lo descargue en PDF.
 *
 * Decisión de Jorge (28/11/2026): por ahora NO se manda por mail. El envío por mail quedó armado
 * (`mailReport`, `src/lib/mail.ts`) y se activa solo cuando se carguen las variables SMTP en Vercel.
 *
 * Las cifras las calcula la app y la IA solo redacta, igual que en el resumen de la pantalla.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_NAME, APP_URL, SLOGAN } from "./brand";
import { loadPortfolio, type PortfolioView } from "./data";
import { money, moneySigned, pct } from "./format";
import { mailConfigured, sendMail, type Mail } from "./mail";
import { periodLabel, periodOf } from "./period";
import { sendToUser, type PushMessage } from "./push";
import { buildFacts, writeSummary, type SummaryFacts, type SummaryText } from "./summary";

export interface Built { facts: SummaryFacts; text: SummaryText | null }

export { periodLabel, periodOf };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** El mail: lo esencial en el cuerpo y el detalle en el PDF adjunto. */
export function reportEmail({ facts: f, text: t, period, previousTotal }: Built & { period: string; previousTotal?: number | null }): Pick<Mail, "subject" | "html" | "text"> {
  const month = periodLabel(period);
  const c = f.currency;
  const diff = previousTotal != null && previousTotal > 0 ? f.total - previousTotal : null;
  const rows: [string, string, number | null][] = [
    ...(diff != null ? [[`Contra el reporte anterior`, `${moneySigned(diff, c)} (${pct(diff / previousTotal!)})`, diff] as [string, string, number]] : []),
    ...(f.net != null ? [[`Resultado vs aportes`, `${moneySigned(f.net, c)}${f.netPct != null ? ` (${pct(f.netPct)})` : ""}`, f.net] as [string, string, number]] : []),
    [`Liquidez`, `${money(f.cash, c)} (${pct(f.cashPct, false)})`, null],
  ];
  const color = (n: number | null) => (n == null || n === 0 ? "#0e1726" : n > 0 ? "#15803d" : "#b42318");
  const points = t?.highlights ?? [];
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f4f5f7;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0e1726">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
  <p style="margin:0 0 4px;font-size:13px;color:#5b6474">${esc(APP_NAME)} · ${esc(SLOGAN)}</p>
  <h1 style="margin:0 0 18px;font-size:22px">Tu resumen de ${esc(month)}</h1>
  <div style="background:#0e1726;color:#ffffff;border-radius:16px;padding:22px">
    <div style="font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:#b8c0cc">${esc(f.scope)}</div>
    <div style="font-size:34px;font-weight:600;margin-top:4px">${esc(money(f.total, c))}</div>
  </div>
  <table role="presentation" style="width:100%;border-collapse:collapse;margin:16px 0;background:#ffffff;border:1px solid #e3e6eb;border-radius:12px">
    ${rows.map(([k, v, n]) => `<tr><td style="padding:11px 14px;font-size:14px;color:#5b6474;border-bottom:1px solid #eef0f3">${esc(k)}</td><td style="padding:11px 14px;font-size:14px;font-weight:600;text-align:right;border-bottom:1px solid #eef0f3;color:${color(n)}">${esc(v)}</td></tr>`).join("")}
  </table>
  ${t?.headline ? `<p style="font-size:15px;line-height:1.5;margin:0 0 12px">${esc(t.headline)}</p>` : ""}
  ${points.length ? `<ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:1.5">${points.map((p) => `<li style="margin-bottom:6px"><b>${esc(p.title)}.</b> ${esc(p.text)}</li>`).join("")}</ul>` : ""}
  <p style="margin:18px 0"><a href="${APP_URL}/reportes" style="display:inline-block;background:#1e40af;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:10px;font-size:14px">Ver en la app</a></p>
  <p style="font-size:13px;color:#5b6474;line-height:1.5;margin:0 0 8px">El detalle completo va en el PDF adjunto. Las cifras salen de lo que cargaste y de los precios del día en que se armó el reporte; no es una recomendación de inversión.</p>
  <p style="font-size:12px;color:#5b6474;line-height:1.5;margin:0">Recibís este mail porque activaste el reporte mensual. Para dejar de recibirlo, desactivalo en <a href="${APP_URL}/cuenta" style="color:#1e40af">Mi cuenta</a>.</p>
</div></body></html>`;
  const text = [
    `Tu resumen de ${month} — ${APP_NAME}`, "", `${f.scope}: ${money(f.total, c)}`,
    ...rows.map(([k, v]) => `${k}: ${v}`), "",
    ...(t?.headline ? [t.headline, ""] : []),
    ...points.map((p) => `- ${p.title}. ${p.text}`), "",
    `Ver en la app: ${APP_URL}/reportes`,
    `Para dejar de recibirlo, desactivalo en Mi cuenta: ${APP_URL}/cuenta`,
  ].join("\n");
  return { subject: `Tu resumen de ${month}: ${money(f.total, c)}`, html, text };
}

/** El aviso que llega al dispositivo. No lleva montos: una notificación se ve con la pantalla bloqueada. */
export function reportPush(period: string, id: string): PushMessage {
  return { title: `Tu reporte de ${periodLabel(period)} está listo`, body: "Tocá para verlo en la app o descargarlo en PDF.", url: `/reportes/${id}`, tag: `reporte-${period}` };
}

/** El mismo PDF que se descarga desde la pantalla del resumen. */
export async function reportPdf({ facts, text }: Built): Promise<Buffer> {
  const { summaryPdf } = await import("./summaryPdf");
  return Buffer.from((await summaryPdf(facts, text)).output("arraybuffer"));
}

/** Manda el reporte a una dirección. */
export async function mailReport(to: string, built: Built, period: string, previousTotal?: number | null) {
  const pdf = await reportPdf(built);
  await sendMail({ to, ...reportEmail({ ...built, period, previousTotal }), attachments: [{ filename: `Resumen ${periodLabel(period)}.pdf`, content: pdf, contentType: "application/pdf" }] });
}

/** Arma el resumen de todo el patrimonio de un usuario (con el cliente de servicio: corre sin sesión). */
export async function buildForOwner(db: SupabaseClient, owner: string, today: string): Promise<Built | null> {
  const { data } = await db.from("portfolios").select("id").eq("owner", owner);
  const views = (await Promise.all((data ?? []).map((p) => loadPortfolio(p.id as string, { client: db })))).filter((v): v is PortfolioView => v != null);
  const facts = buildFacts(views, true, today);
  if (!facts) return null;
  return { facts, text: await writeSummary(facts).catch(() => null) };
}

export interface MonthlyDeps {
  db: SupabaseClient;
  today?: string;
  /** Cuánto tiempo puede usar esta pasada antes de dejar el resto para la siguiente. */
  budgetMs?: number;
  build?: typeof buildForOwner;
  /** Aviso al dispositivo; devuelve a cuántos dispositivos llegó. */
  notify?: (db: SupabaseClient, owner: string, msg: PushMessage) => Promise<number>;
  send?: typeof mailReport;
  canSend?: () => boolean;
  now?: () => number;
}

/**
 * Una pasada del armado mensual. Se puede llamar muchas veces: cada usuario recibe un solo reporte por mes
 * (la fila se guarda antes de avisar y es única por usuario y mes).
 */
export async function runMonthly({ db, today = new Date().toISOString().slice(0, 10), budgetMs = 40_000, build = buildForOwner, notify = sendToUser, send = mailReport, canSend = mailConfigured, now = Date.now }: MonthlyDeps) {
  const started = now();
  const period = periodOf(today);
  const out = { period, saved: 0, notified: 0, sent: 0, empty: 0, failed: 0, pending: 0 };
  const [{ data: prefs, error }, { data: done }] = await Promise.all([
    db.from("report_prefs").select("owner").eq("monthly", true),
    db.from("reports").select("owner").eq("period", period),
  ]);
  if (error) throw new Error(error.message);
  const ready = new Set((done ?? []).map((r) => r.owner as string));
  const owners = (prefs ?? []).map((p) => p.owner as string).filter((o) => !ready.has(o));

  for (const [i, owner] of owners.entries()) {
    if (now() - started > budgetMs) { out.pending = owners.length - i; break; }
    try {
      const built = await build(db, owner, today);
      if (!built) { out.empty++; continue; }
      const { data: last } = await db.from("reports").select("facts").eq("owner", owner).lt("period", period).order("period", { ascending: false }).limit(1).maybeSingle();
      const previousTotal = (last?.facts as SummaryFacts | undefined)?.total ?? null;
      const { data: row, error: insertError } = await db.from("reports").insert({ owner, period, facts: built.facts, text: built.text }).select("id").single();
      if (insertError || !row) continue; // otra pasada lo guardó primero: no se avisa dos veces
      out.saved++;
      // Aviso al dispositivo. Quien no tiene notificaciones activadas lo ve igual en el Inicio, como un cartel.
      const devices = await notify(db, owner, reportPush(period, row.id as string)).catch(() => 0);
      if (devices > 0) { await db.from("reports").update({ notified_at: new Date().toISOString() }).eq("id", row.id); out.notified++; }
      // Mail: solo si alguna vez se configura el envío.
      if (!canSend()) continue;
      const { data: user } = await db.auth.admin.getUserById(owner);
      const to = user?.user?.email;
      if (!to) { await db.from("reports").update({ email_error: "El usuario no tiene mail." }).eq("id", row.id); continue; }
      try {
        await send(to, built, period, previousTotal);
        await db.from("reports").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
        out.sent++;
      } catch (e) {
        await db.from("reports").update({ email_error: String((e as Error).message ?? e).slice(0, 300) }).eq("id", row.id);
        out.failed++;
      }
    } catch {
      out.failed++;
    }
  }
  return out;
}
