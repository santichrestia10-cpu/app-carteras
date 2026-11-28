"use client";
import { useState } from "react";
import { signOut } from "@/app/actions";
import { authError } from "@/lib/authErrors";
import { createClient } from "@/lib/supabase/browser";
import ThemePicker from "@/components/ThemePicker";

/** Cuenta del usuario: cambiar la contraseña (también después de "olvidé mi contraseña") y cerrar sesión. */
export default function AccountPanel({ email, name, children }: { email: string; name: string; children?: React.ReactNode }) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function change(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) { setError("Usá al menos 8 caracteres."); return; }
    setBusy(true); setError(null); setDone(false);
    try {
      const { error } = await createClient().auth.updateUser({ password });
      if (error) setError(authError(error)); else { setDone(true); setPassword(""); }
    } catch (err) { setError(authError(err as Error)); }
    setBusy(false);
  }

  return (
    <>
      <section className="card stack-sm">
        <span className="xs muted">Ingresaste como</span>
        <b>{name || email}</b>
        {name && <span className="small muted">{email}</span>}
      </section>

      <ThemePicker />

      {children}

      <form className="card stack" onSubmit={change}>
        <h2 className="h2">Elegir una contraseña nueva</h2>
        {/* Campo oculto para que el gestor de contraseñas asocie la clave nueva con este email. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <div className="field"><label htmlFor="np">Contraseña nueva</label>
          <div style={{ position: "relative" }}>
            <input id="np" name="new-password" className="input" type={show ? "text" : "password"} required minLength={8} autoComplete="new-password" autoCapitalize="none" autoCorrect="off"
              value={password} onChange={(e) => setPassword(e.target.value)} style={{ paddingRight: 76 }} />
            <button type="button" className="link-btn" onClick={() => setShow(!show)} style={{ position: "absolute", right: 6, top: 4, height: 40, padding: "0 10px" }}>{show ? "Ocultar" : "Mostrar"}</button>
          </div>
          <span className="xs muted">Al menos 8 caracteres.</span>
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        {done && <div className="notice" role="status">✅ Contraseña cambiada. Seguís con la sesión abierta en este dispositivo.</div>}
        <button className="btn primary" disabled={busy || !password}>{busy ? "Guardando…" : "Guardar contraseña"}</button>
      </form>

      <section className="card stack-sm">
        <h2 className="h2">Cerrar sesión</h2>
        <span className="xs muted">Se cierra solo en este dispositivo. En los demás seguís con la sesión abierta.</span>
        <form action={signOut}><button className="btn block" style={{ color: "var(--neg)" }}>Cerrar sesión en este dispositivo</button></form>
      </section>
    </>
  );
}
