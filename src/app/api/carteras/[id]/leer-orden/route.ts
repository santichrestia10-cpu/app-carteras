import { NextResponse, type NextRequest } from "next/server";
import { normCurrency } from "@/lib/fx";
import { parseDocument } from "@/lib/import/pipeline";
import { MAX_FILE_BYTES } from "@/lib/importService";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

/**
 * Lee una captura o PDF de una orden (boleto, confirmación de compra/venta) y
 * devuelve las operaciones encontradas para precargar el formulario. No guarda nada.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" }, { status: 401 });
  const { data: portfolio } = await supabase.from("portfolios").select("id").eq("id", id).maybeSingle();
  if (!portfolio) return NextResponse.json({ error: "Cartera no encontrada." }, { status: 404 });

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No llegó la imagen." }, { status: 400 });
  if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "La imagen supera los 15 MB." }, { status: 400 });
  try {
    const doc = await parseDocument({ name: file.name || "captura-orden.jpg", type: file.type, buffer: await file.arrayBuffer() });
    if (doc.failed) return NextResponse.json({ error: doc.failed }, { status: 422 });
    const transactions = doc.data.transactions
      .filter((t) => t.type !== "other")
      .map((t) => ({ ...t, currency: normCurrency(t.currency) ?? normCurrency(doc.data.currency) ?? "USD" }));
    if (!transactions.length) return NextResponse.json({ error: "No encontré una operación en la imagen. Probá con una captura donde se vea el ticker, la cantidad y el precio." }, { status: 422 });
    return NextResponse.json({ transactions, warnings: doc.warnings.filter((w) => !w.startsWith("Leído con IA")) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "No se pudo leer la imagen." }, { status: 500 });
  }
}
