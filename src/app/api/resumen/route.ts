import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { listPortfolios, loadPortfolio } from "@/lib/data";
import { buildFacts, writeSummary } from "@/lib/summary";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const Input = z.object({ scope: z.union([z.literal("todo"), z.string().uuid()]) });

/** Arma el resumen ejecutivo de todo el patrimonio o de una cartera. No guarda nada. */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" }, { status: 401 });
  const parsed = Input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  const all = parsed.data.scope === "todo";
  // La seguridad por fila deja ver solo las carteras propias.
  const ids = all ? (await listPortfolios()).map((p) => p.id) : [parsed.data.scope];
  const views = (await Promise.all(ids.map((id) => loadPortfolio(id)))).filter((v) => v != null);
  if (!views.length) return NextResponse.json({ error: "Cartera no encontrada." }, { status: 404 });
  const facts = buildFacts(views, all);
  if (!facts) return NextResponse.json({ error: "Todavía no hay datos para resumir. Cargá documentos primero." }, { status: 422 });
  const text = await writeSummary(facts);
  return NextResponse.json({ facts, text });
}
