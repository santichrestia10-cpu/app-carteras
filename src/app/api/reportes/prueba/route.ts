import { NextResponse } from "next/server";
import { listPortfolios, loadPortfolio } from "@/lib/data";
import { mailConfigured } from "@/lib/mail";
import { mailReport, periodOf } from "@/lib/monthlyReport";
import { buildFacts, writeSummary } from "@/lib/summary";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

/** "Enviarme uno de prueba": arma el reporte ahora y lo manda al mail del propio usuario. No guarda nada. */
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" }, { status: 401 });
  if (!user.email) return NextResponse.json({ error: "Tu cuenta no tiene un mail." }, { status: 422 });
  if (!mailConfigured()) return NextResponse.json({ error: "El envío de mails todavía no está configurado." }, { status: 503 });
  const views = (await Promise.all((await listPortfolios()).map((p) => loadPortfolio(p.id)))).filter((v) => v != null);
  const facts = buildFacts(views, true);
  if (!facts) return NextResponse.json({ error: "Todavía no hay datos para resumir. Cargá documentos primero." }, { status: 422 });
  const text = await writeSummary(facts).catch(() => null);
  try {
    await mailReport(user.email, { facts, text }, periodOf(new Date().toISOString().slice(0, 10)));
  } catch (e) {
    return NextResponse.json({ error: `No se pudo enviar el mail: ${(e as Error).message}` }, { status: 502 });
  }
  return NextResponse.json({ sent: true, to: user.email });
}
