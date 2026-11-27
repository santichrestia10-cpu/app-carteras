import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { combine } from "@/lib/importService";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const Input = z.object({ documentIds: z.array(z.string().uuid()).min(1).max(20) });

/** Une los archivos ya leídos y los compara con la cartera. No guarda nada. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" }, { status: 401 });
  const { data: portfolio } = await supabase.from("portfolios").select("id").eq("id", id).maybeSingle();
  if (!portfolio) return NextResponse.json({ error: "Cartera no encontrada." }, { status: 404 });
  const parsed = Input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  try {
    return NextResponse.json(await combine(supabase, id, parsed.data.documentIds));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "No se pudieron combinar los archivos." }, { status: 500 });
  }
}
