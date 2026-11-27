import "server-only";
/**
 * Notificaciones push (Web Push). Las claves VAPID se generan solas la primera
 * vez y quedan guardadas en la base (tabla app_secrets, solo accesible con la
 * clave de servicio), así nadie tiene que copiarlas a mano.
 */
import * as webpush from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "./supabase/server";

let cached: { publicKey: string; privateKey: string } | null = null;

export async function vapidKeys(): Promise<{ publicKey: string; privateKey: string } | null> {
  if (cached) return cached;
  const db = createServiceClient();
  if (!db) return null;
  const read = async () => {
    const { data } = await db.from("app_secrets").select("key, value").in("key", ["vapid_public", "vapid_private"]);
    const m = Object.fromEntries((data ?? []).map((r) => [r.key, r.value as string]));
    return m.vapid_public && m.vapid_private ? { publicKey: m.vapid_public, privateKey: m.vapid_private } : null;
  };
  let keys = await read();
  if (!keys) {
    const k = webpush.generateVAPIDKeys();
    await db.from("app_secrets").upsert([{ key: "vapid_public", value: k.publicKey }, { key: "vapid_private", value: k.privateKey }], { onConflict: "key", ignoreDuplicates: true });
    keys = await read();
  }
  cached = keys;
  return keys;
}

export interface PushMessage { title: string; body: string; url?: string; tag?: string }

/** Manda una notificación a todos los dispositivos del usuario. Devuelve cuántos la recibieron. */
export async function sendToUser(db: SupabaseClient, owner: string, msg: PushMessage): Promise<number> {
  const keys = await vapidKeys();
  if (!keys) return 0;
  webpush.setVapidDetails("https://app-carteras-six.vercel.app", keys.publicKey, keys.privateKey);
  const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("owner", owner);
  let ok = 0;
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 3600 });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // Suscripción vencida o dada de baja en el dispositivo: se borra.
      if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
    }
  }));
  return ok;
}
