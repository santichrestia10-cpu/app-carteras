import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// "/ver" son los links de solo lectura; el revisor de alertas lo llama un cron sin sesión (valida su propia clave).
const PUBLIC = ["/login", "/registro", "/auth", "/manifest.webmanifest", "/configurar", "/ver", "/sw.js", "/api/alertas/revisar"];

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
  const { data } = await supabase.auth.getUser();
  const isPublic = PUBLIC.some((p) => path === p || path.startsWith(p + "/"));
  if (!data.user && !isPublic) {
    const to = new URL("/login", request.url);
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
