import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { confirm, ConfirmInput } from "@/lib/importService";
import { createClient } from "@/lib/supabase/server";

/** Paso 2: guarda en la cartera lo que el usuario revisó y confirmó. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" }, { status: 401 });
  const { data: portfolio } = await supabase.from("portfolios").select("id, benchmark").eq("id", id).maybeSingle();
  if (!portfolio) return NextResponse.json({ error: "Cartera no encontrada." }, { status: 404 });
  const parsed = ConfirmInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos inválidos: " + parsed.error.issues[0]?.message }, { status: 400 });
  try {
    const res = await confirm(supabase, id, parsed.data, portfolio.benchmark);
    revalidatePath(`/carteras/${id}`, "layout");
    revalidatePath("/");
    return NextResponse.json(res);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
