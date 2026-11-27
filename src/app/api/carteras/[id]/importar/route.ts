import { NextResponse, type NextRequest } from "next/server";
import { analyze, MAX_FILE_BYTES } from "@/lib/importService";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120;

/** Paso 1: lee los archivos subidos y devuelve lo encontrado (no guarda la cartera). */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sesión vencida. Volvé a ingresar." }, { status: 401 });
  const { data: portfolio } = await supabase.from("portfolios").select("id").eq("id", id).maybeSingle();
  if (!portfolio) return NextResponse.json({ error: "Cartera no encontrada." }, { status: 404 });

  const form = await request.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (!files.length) return NextResponse.json({ error: "No llegó ningún archivo." }, { status: 400 });
  if (files.length > 10) return NextResponse.json({ error: "Subí hasta 10 archivos por vez." }, { status: 400 });
  const big = files.find((f) => f.size > MAX_FILE_BYTES);
  if (big) return NextResponse.json({ error: `${big.name} supera los 15 MB.` }, { status: 400 });

  try {
    const uploaded = await Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, buffer: await f.arrayBuffer() })));
    return NextResponse.json(await analyze(supabase, user.id, id, uploaded));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "No se pudieron leer los archivos." }, { status: 500 });
  }
}
