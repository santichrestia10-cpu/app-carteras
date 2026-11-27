import { NextResponse, type NextRequest } from "next/server";
import { checkAlerts } from "@/lib/alertCheck";
import { createServiceClient } from "@/lib/supabase/server";

export const maxDuration = 60;

/**
 * Revisa todas las alertas activas. Lo llama un cron de la base cada 15 minutos
 * (con una clave guardada en la propia base) o el usuario desde la pantalla de alertas.
 */
export async function POST(request: NextRequest) {
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "Sin configurar." }, { status: 500 });
  const { data: secret } = await db.from("app_secrets").select("value").eq("key", "cron").maybeSingle();
  if (!secret?.value || request.headers.get("x-cron-secret") !== secret.value) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  return NextResponse.json(await checkAlerts());
}

