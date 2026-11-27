"use client";
import { useState, useTransition } from "react";
import { createShare, revokeShare } from "@/app/actions";
import { date } from "@/lib/format";

type Share = { id: string; token: string; label: string | null; created_at: string; last_viewed_at: string | null };

/** Links de solo lectura para mostrar la cartera a otra persona (ej. el asesor) sin darle acceso a la cuenta. */
export default function ShareManager({ portfolioId, shares, bare = false }: { portfolioId: string; shares: Share[]; bare?: boolean }) {
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const link = (t: string) => `${window.location.origin}/ver/${t}`;

  const share = async (t: string, name: string | null) => {
    const url = link(t);
    if (navigator.share) {
      try { await navigator.share({ title: "Cartera", text: `Te comparto mi cartera${name ? ` (${name})` : ""}, solo lectura:`, url }); return; } catch { /* cancelado: se copia */ }
    }
    await navigator.clipboard.writeText(url);
    setCopied(t);
    setTimeout(() => setCopied(null), 2500);
  };

  return (
    <section className={bare ? "stack" : "card stack"}>
      <div className="stack-sm" style={{ gap: 4 }}>
        {!bare && <h2 className="h2">Compartir (solo lectura)</h2>}
        <span className="xs muted" style={{ lineHeight: 1.5 }}>Generá un link para que otra persona, por ejemplo tu asesor, vea esta cartera sin crear una cuenta. Ve el resumen, las posiciones y los movimientos; no ve tus notas ni puede cambiar nada. Podés cortar el acceso cuando quieras.</span>
      </div>
      <form className="grid2" style={{ gridTemplateColumns: "1fr auto" }} onSubmit={(e) => {
        e.preventDefault(); setError(null);
        start(async () => {
          const r = await createShare(portfolioId, label);
          if (r.error) setError(r.error); else { setLabel(""); if (r.token) await share(r.token, label || null); }
        });
      }}>
        <input className="input" placeholder="Para quién (ej. Mi asesor)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Para quién es el link" />
        <button className="btn primary" disabled={pending}>{pending ? "Creando…" : "Crear link"}</button>
      </form>
      {error && <div className="error">{error}</div>}
      {shares.length > 0 && <span className="xs strong muted" style={{ marginTop: 4 }}>Links activos ({shares.length})</span>}
      {shares.map((s) => (
        <div key={s.id} className="stack-sm" style={{ gap: 4, padding: "10px 0", borderTop: "1px solid var(--line-soft)" }}>
          <div className="row small" style={{ alignItems: "center" }}>
            <b>{s.label || "Link sin nombre"}</b>
            <span className="xs muted">{s.last_viewed_at ? `Visto el ${date(s.last_viewed_at.slice(0, 10), false)}` : "Sin abrir todavía"}</span>
          </div>
          <div className="row xs muted" style={{ alignItems: "center" }}>
            <span>Creado el {date(s.created_at.slice(0, 10))}</span>
            <span style={{ display: "flex", gap: 14 }}>
              <button type="button" className="link-btn" style={{ padding: 0 }} onClick={() => share(s.token, s.label)}>{copied === s.token ? "¡Copiado!" : "Compartir link"}</button>
              <button type="button" className="link-btn" style={{ padding: 0, color: "var(--neg)" }} onClick={() => { if (window.confirm("¿Cortar el acceso? El link deja de funcionar.")) start(() => revokeShare(portfolioId, s.id)); }}>Cortar acceso</button>
            </span>
          </div>
        </div>
      ))}
    </section>
  );
}
