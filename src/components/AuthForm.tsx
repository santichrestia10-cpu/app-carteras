"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { authError, safeNext } from "@/lib/authErrors";
import { createClient } from "@/lib/supabase/browser";
import { Lock, Logo } from "./icons";

const LAST_EMAIL = "carteras:email";

export default function AuthForm({ mode }: { mode: "login" | "registro" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState<"submit" | "reset" | "resend" | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState(false);

  // Recuerda el último email usado en este dispositivo y muestra avisos que llegan por la dirección.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    let saved = "";
    try { saved = localStorage.getItem(LAST_EMAIL) ?? ""; } catch { /* sin almacenamiento */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved) setEmail((cur) => cur || saved);
    if (q.get("error") === "link") setError("El link venció o se abrió en otro navegador. Pedí uno nuevo desde este dispositivo.");
    if (q.get("aviso") === "sesion") setInfo("Tu sesión venció. Ingresá de nuevo y seguís donde estabas.");
    if (q.get("aviso") === "clave") setInfo("Contraseña cambiada. Ingresá con la nueva.");
  }, []);

  const cleanEmail = () => email.trim().toLowerCase();
  const go = () => {
    try { localStorage.setItem(LAST_EMAIL, cleanEmail()); } catch { /* sin almacenamiento */ }
    // Navegación completa: así el servidor arma la pantalla ya con la sesión nueva.
    window.location.replace(safeNext(new URLSearchParams(window.location.search).get("next")));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("submit"); setError(null); setInfo(null); setNeedsConfirm(false);
    try {
      const supabase = createClient();
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail(), password });
        if (error) {
          setNeedsConfirm(error.code === "email_not_confirmed" || /not confirmed/i.test(error.message));
          setError(authError(error));
        } else { go(); return; }
      } else {
        if (password.length < 8) { setError("La contraseña tiene que tener al menos 8 caracteres."); setBusy(null); return; }
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail(), password,
          options: { data: { name: name.trim() }, emailRedirectTo: `${location.origin}/auth/confirm` },
        });
        if (error) setError(authError(error));
        else if (data.session) { go(); return; }
        // Con confirmación por email activa, un email ya registrado vuelve sin identidades (y sin error).
        else if (data.user && data.user.identities?.length === 0) setError("Ya hay una cuenta con ese email. Ingresá o recuperá la contraseña.");
        else { setInfo("Te mandamos un email para confirmar la cuenta. Abrilo en este dispositivo y listo."); setNeedsConfirm(true); }
      }
    } catch (err) {
      setError(authError(err as Error));
    }
    setBusy(null);
  }

  async function reset() {
    if (busy) return;
    if (!cleanEmail()) { setError("Escribí tu email arriba y volvé a tocar “¿Olvidaste tu contraseña?”."); return; }
    setBusy("reset"); setError(null); setInfo(null);
    try {
      const { error } = await createClient().auth.resetPasswordForEmail(cleanEmail(), { redirectTo: `${location.origin}/auth/confirm?next=/cuenta` });
      if (error) setError(authError(error));
      else setInfo("Si hay una cuenta con ese email, te llega un mensaje para elegir una contraseña nueva. Abrilo en este dispositivo.");
    } catch (err) { setError(authError(err as Error)); }
    setBusy(null);
  }

  async function resend() {
    if (busy) return;
    setBusy("resend"); setError(null);
    try {
      const { error } = await createClient().auth.resend({ type: "signup", email: cleanEmail(), options: { emailRedirectTo: `${location.origin}/auth/confirm` } });
      if (error) setError(authError(error)); else setInfo("Te reenviamos el email de confirmación. Revisá también el correo no deseado.");
    } catch (err) { setError(authError(err as Error)); }
    setBusy(null);
  }

  return (
    <main className="page" style={{ paddingTop: 64 }}>
      <div className="stack">
        <div style={{ width: 52, height: 52, borderRadius: 14, background: "var(--logo-bg)", display: "flex", alignItems: "center", justifyContent: "center" }}><Logo /></div>
        <h1 style={{ fontFamily: "var(--display)", fontSize: 32, letterSpacing: "-0.02em" }}>{mode === "login" ? "Carteras" : "Crear cuenta"}</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.45 }}>Todas tus carteras de inversión, de cualquier broker, en una sola vista.</p>
      </div>
      <form onSubmit={submit} className="stack" style={{ marginTop: 28, gap: 16 }} noValidate={false}>
        {mode === "registro" && (
          <div className="field"><label htmlFor="name">Nombre</label><input id="name" name="name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" autoCapitalize="words" enterKeyHint="next" /></div>
        )}
        <div className="field"><label htmlFor="email">Email</label>
          <input id="email" name="email" className="input" type="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)}
            autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" placeholder="nombre@empresa.com" />
        </div>
        <div className="field"><label htmlFor="pass">Contraseña</label>
          <div style={{ position: "relative" }}>
            <input id="pass" name="password" className="input" type={show ? "text" : "password"} required minLength={mode === "registro" ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "login" ? "current-password" : "new-password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" style={{ paddingRight: 76 }} />
            <button type="button" className="link-btn" onClick={() => setShow(!show)} aria-pressed={show}
              style={{ position: "absolute", right: 6, top: 4, height: 40, padding: "0 10px" }}>{show ? "Ocultar" : "Mostrar"}</button>
          </div>
          {mode === "registro" && <span className="xs muted">Al menos 8 caracteres.</span>}
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        {info && <div className="notice" role="status">{info}</div>}
        {needsConfirm && <button type="button" className="link-btn" style={{ alignSelf: "flex-start", padding: 0 }} disabled={busy != null} onClick={resend}>{busy === "resend" ? "Reenviando…" : "Reenviar el email de confirmación"}</button>}
        <button className="btn primary block" disabled={busy != null}>
          {busy === "submit" ? <><span className="spinner" aria-hidden="true" /> {mode === "login" ? "Ingresando…" : "Creando la cuenta…"}</> : mode === "login" ? "Ingresar" : "Crear cuenta"}
        </button>
        {mode === "login" && <button type="button" className="link-btn" style={{ alignSelf: "center" }} disabled={busy != null} onClick={reset}>{busy === "reset" ? "Enviando…" : "¿Olvidaste tu contraseña?"}</button>}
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
