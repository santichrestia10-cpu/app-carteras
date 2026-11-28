import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// "/ver" son los links de solo lectura; el revisor de alertas lo llama un cron sin sesión (valida su propia clave).
const PUBLIC = ["/login", "/registro", "/auth", "/manifest.webmanifest", "/configurar", "/ver", "/sw.js", "/api/alertas/revisar", "/api/reportes/mensual"];

/** Refresca la sesión en cada pedido y manda al login a quien no la tiene. */
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const path = request.nextUrl.pathname;
  if (!url || !anon) {
    // Sin Supabase configurado: solo se muestra la pantalla de configuración.
    if (path.startsWith("/configurar")) return NextResponse.next();
    return NextResponse.redirect(new URL("/configurar", request.url));
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(list) {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  // getClaims valida la sesión sin ir a la red cuando puede (y la renueva sola si venció).
  const { data: claims, error } = await supabase.auth.getClaims();
  const data = { user: claims?.claims?.sub ? { id: claims.claims.sub } : null };
  const isPublic = PUBLIC.some((p) => path === p || path.startsWith(p + "/"));
  // Si hay una sesión guardada pero no se pudo comprobar por un problema pasajero de red,
  // no se manda a ingresar de nuevo: se reintenta solo.
  const err = error as { name?: string; status?: number } | null;
  const hasSession = request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
  const transient = !data.user && hasSession && err != null && (err.name === "AuthRetryableFetchError" || err.status === 0 || (err.status ?? 0) >= 500);
  if (transient && !isPublic) {
    if (path.startsWith("/api/")) return NextResponse.json({ error: "No se pudo comprobar la sesión. Probá de nuevo." }, { status: 503 });
    return new NextResponse(
      '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="3"><title>Carteras</title></head><body style="font-family:system-ui;display:flex;min-height:90vh;align-items:center;justify-content:center;color:#0e1726;background:#f4f5f7"><p>Reconectando…</p></body></html>',
      { status: 503, headers: { "content-type": "text/html; charset=utf-8", "retry-after": "3" } },
    );
  }
  if (!data.user && !isPublic) {
    // Las llamadas de la app (API) reciben un error claro en vez de la página de ingreso.
    if (path.startsWith("/api/")) return NextResponse.json({ error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" }, { status: 401 });
    // Las acciones del servidor también: se manda a ingresar y después se vuelve a la misma pantalla.
    const to = new URL("/login", request.url);
    if (path !== "/") { to.searchParams.set("next", path + request.nextUrl.search); to.searchParams.set("aviso", "sesion"); }
    return NextResponse.redirect(to);
  }
  if (data.user && (path === "/login" || path === "/registro")) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|.*\\.(?:png|svg|jpg|jpeg|webp|ico)$).*)"],
};
