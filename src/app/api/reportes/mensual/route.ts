import { NextResponse, type NextRequest } from "next/server";
import { runMonthly } from "@/lib/monthlyReport";
import { createServiceClient } from "@/lib/supabase/server";

export const maxDuration = 60;

/** Envío del reporte mensual. Lo llama el cron de la base el día 1 (con la clave guardada en la propia base). */
export async function POST(request: NextRequest) {
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "Sin configurar." }, { status: 500 });
  const { data: secret } = await db.from("app_secrets").select("value").eq("key", "cron").maybeSingle();
  if (!secret?.value || request.headers.get("x-cron-secret") !== secret.value) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return NextResponse.json(await runMonthly({ db }));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
