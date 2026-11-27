"use client";
import { useActionState } from "react";
import type { FormState } from "@/app/actions";

const PLATFORMS = ["Pershing", "Interactive Brokers", "Charles Schwab", "InvertirOnline", "Balanz", "Bull Market", "Cocos Capital", "PPI", "Inviu", "Banco"];

export default function PortfolioForm({ action, submitLabel, defaults }: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  submitLabel: string;
  defaults?: { name?: string; platform?: string | null; base_currency?: string; benchmark?: string };
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="stack" style={{ gap: 16 }}>
      <div className="field"><label htmlFor="name">Nombre de la cartera</label><input id="name" name="name" className="input" required defaultValue={defaults?.name} placeholder="Ej.: Cuenta personal, Sociedad X" /></div>
      <div className="field">
        <label htmlFor="platform">Plataforma (opcional)</label>
        <input id="platform" name="platform" className="input" list="platforms" defaultValue={defaults?.platform ?? ""} placeholder="Broker o banco" />
        <datalist id="platforms">{PLATFORMS.map((p) => <option key={p} value={p} />)}</datalist>
        <span className="xs muted">Se completa solo al leer el primer documento si lo dejás vacío.</span>
      </div>
      <div className="grid2">
        <div className="field">
          <label htmlFor="cur">Moneda</label>
          <select id="cur" name="base_currency" className="select" defaultValue={defaults?.base_currency ?? "USD"}>
            <option value="USD">USD</option><option value="ARS">ARS</option><option value="EUR">EUR</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="bench">Comparar con</label>
          <select id="bench" name="benchmark" className="select" defaultValue={defaults?.benchmark ?? "SPY"}>
            <option value="SPY">S&amp;P 500 (SPY)</option><option value="QQQ">Nasdaq 100 (QQQ)</option><option value="ACWI">Mundo (ACWI)</option><option value="AGG">Bonos EE.UU. (AGG)</option>
          </select>
        </div>
      </div>
      {state?.error && <div className="error">{state.error}</div>}
      {state?.ok && <div className="notice">Cambios guardados.</div>}
      <button className="btn primary block" disabled={pending}>{pending ? "Guardando…" : submitLabel}</button>
    </form>
  );
}
