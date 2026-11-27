import { configured } from "@/lib/env";
import { redirect } from "next/navigation";

export const metadata = { title: "Configuración pendiente" };

export default function Page() {
  if (configured) redirect("/");
  return (
    <main className="page" style={{ paddingTop: 48 }}>
      <h1 style={{ fontFamily: "var(--display)", fontSize: 26 }}>Falta conectar la base de datos</h1>
      <p className="muted" style={{ lineHeight: 1.5 }}>
        La app está publicada pero todavía no tiene cargadas las variables <code>NEXT_PUBLIC_SUPABASE_URL</code> y{" "}
        <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>. Cargalas en Vercel → Settings → Environment Variables y volvé a desplegar.
      </p>
    </main>
  );
}
