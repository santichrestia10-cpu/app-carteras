import { NextResponse, type NextRequest } from "next/server";
import { MAX_FILE_BYTES, readFile, type FileRef } from "@/lib/importService";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120;

/**
 * Lee UN archivo de la carga (no guarda nada en la cartera). Acepta:
 *  - JSON { name, type, hash }            → responde la lectura en caché o dónde subirlo;
 *  - JSON { name, type, hash, path }      → el archivo ya está en el almacenamiento privado;
 *  - formulario con "file" (hasta ~4 MB)  → el archivo viene en el pedido.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  // Lecturas por etapas: partes nuevas solo hasta los 70 s, así la respuesta llega antes del límite de 120 s.
  const deadline = Date.now() + 70_000;
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" }, { status: 401 });
  const { data: portfolio } = await supabase.from("portfolios").select("id").eq("id", id).maybeSingle();
  if (!portfolio) return NextResponse.json({ error: "Cartera no encontrada." }, { status: 404 });

  let ref: FileRef;
  try {
    if ((request.headers.get("content-type") ?? "").includes("application/json")) {
      const b = (await request.json()) as Record<string, unknown>;
      ref = { name: String(b.name ?? "archivo").slice(0, 250), type: typeof b.type === "string" ? b.type : null, hash: typeof b.hash === "string" ? b.hash : null, path: typeof b.path === "string" ? b.path : null, force: b.force === true, deadline };
    } else {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return NextResponse.json({ error: "No llegó el archivo." }, { status: 400 });
      if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: `${file.name} supera los 15 MB.` }, { status: 413 });
      ref = { name: file.name || "archivo", type: file.type, hash: typeof form.get("hash") === "string" ? (form.get("hash") as string) : null, buffer: await file.arrayBuffer(), force: form.get("force") === "1", deadline };
    }
  } catch {
    return NextResponse.json({ error: "No se pudo recibir el archivo. Probá de nuevo." }, { status: 400 });
  }
  try {
    return NextResponse.json(await readFile(supabase, user.id, id, ref));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "No se pudo leer el archivo." }, { status: 500 });
  }
}
