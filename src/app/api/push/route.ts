import { NextResponse, type NextRequest } from "next/server";
import { sendToUser, vapidKeys } from "@/lib/push";
import { createClient, createServiceClient } from "@/lib/supabase/server";

/** Clave pública para suscribir el dispositivo. */
export async function GET() {
  const keys = await vapidKeys();
  if (!keys) return NextResponse.json({ error: "Notificaciones no disponibles." }, { status: 500 });
  return NextResponse.json({ publicKey: keys.publicKey });
}

/** Guarda la suscripción de este dispositivo (o manda una prueba con { test: true }). */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sesión vencida." }, { status: 401 });
  const body = await request.json();
  if (body.test) {
    const n = await sendToUser(createServiceClient()!, user.id, { title: "Carteras", body: "Las notificaciones de tus alertas llegan a este dispositivo. ✅", url: "/" });
    return NextResponse.json({ sent: n });
  }
  const s = body.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!s?.endpoint || !s.keys?.p256dh || !s.keys?.auth) return NextResponse.json({ error: "Suscripción inválida." }, { status: 400 });
  // Si el mismo dispositivo ya estaba (con otro usuario), se reemplaza.
  await createServiceClient()!.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
  const { error } = await supabase.from("push_subscriptions").insert({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, device: (request.headers.get("user-agent") ?? "").slice(0, 200) });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const supabase = await createClient();
  const { endpoint } = await request.json();
  await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
  return NextResponse.json({ ok: true });
}
