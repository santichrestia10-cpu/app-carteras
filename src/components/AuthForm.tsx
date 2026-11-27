"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { Lock, Logo } from "./icons";

export default function AuthForm({ mode }: { mode: "login" | "registro" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setInfo(null);
    const supabase = createClient();
    if (mode === "login") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setError(error.message === "Invalid login credentials" ? "Email o contraseña incorrectos." : error.message);
      else { router.replace("/"); router.refresh(); }
    } else {
      if (password.length < 8) { setError("La contraseña tiene que tener al menos 8 caracteres."); setBusy(false); return; }
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: { data: { name }, emailRedirectTo: `${location.origin}/auth/confirm` },
      });
      if (error) setError(error.message);
      else if (data.session) { router.replace("/"); router.refresh(); }
      else setInfo("Te mandamos un email para confirmar la cuenta. Abrilo y después ingresá.");
    }
    setBusy(false);
  }

  async function reset() {
    if (!email) { setError("Escribí tu email y volvé a tocar “¿Olvidaste tu contraseña?”."); return; }
    const { error } = await createClient().auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth/confirm?next=/cuenta` });
    if (error) setError(error.message); else setInfo("Te mandamos un email para elegir una contraseña nueva.");
  }

  return (
    <main className="page" style={{ paddingTop: 64 }}>
      <div className="stack">
        <div style={{ width: 52, height: 52, borderRadius: 14, background: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center" }}><Logo /></div>
        <h1 style={{ fontFamily: "var(--display)", fontSize: 32, letterSpacing: "-0.02em" }}>{mode === "login" ? "Carteras" : "Crear cuenta"}</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.45 }}>Todas tus carteras de inversión, de cualquier broker, en una sola vista.</p>
      </div>
      <form onSubmit={submit} className="stack" style={{ marginTop: 28, gap: 16 }}>
        {mode === "registro" && (
          <div className="field"><label htmlFor="name">Nombre</label><input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>
        )}
        <div className="field"><label htmlFor="email">Email</label><input id="email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="nombre@empresa.com" /></div>
        <div className="field"><label htmlFor="pass">Contraseña</label><input id="pass" className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} /></div>
        {error && <div className="error" role="alert">{error}</div>}
        {info && <div className="notice" role="status">{info}</div>}
        <button className="btn primary block" disabled={busy}>{busy ? "Un momento…" : mode === "login" ? "Ingresar" : "Crear cuenta"}</button>
        {mode === "login" && <button type="button" className="link-btn" style={{ alignSelf: "center" }} onClick={reset}>¿Olvidaste tu contraseña?</button>}
      </form>
      <div className="stack" style={{ marginTop: "auto", alignItems: "center", gap: 16 }}>
        <div className="small muted">
          {mode === "login" ? <>¿No tenés cuenta? <Link href="/registro" className="strong">Crear cuenta</Link></> : <>¿Ya tenés cuenta? <Link href="/login" className="strong">Ingresar</Link></>}
        </div>
        <div className="xs muted" style={{ display: "flex", gap: 8, alignItems: "center" }}><Lock size={14} /> Cada usuario ve solo sus propias carteras.</div>
      </div>
    </main>
  );
}
