"use client";
import { useActionState } from "react";
import type { FormState } from "@/app/actions";
import { PLATFORM_NAMES as PLATFORMS } from "@/lib/platformGuides";
import Select from "@/components/Select";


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
        <span className="xs muted">Con la plataforma elegida, la app te muestra qué archivos subir y dónde descargarlos.</span>
      </div>
      <div className="grid2">
        <div className="field">
          <label htmlFor="cur">Moneda</label>
          <Select id="cur" name="base_currency" defaultValue={defaults?.base_currency ?? "USD"}
            options={[{ value: "USD", label: "Dólares (USD)" }, { value: "ARS", label: "Pesos (ARS)" }, { value: "EUR", label: "Euros (EUR)" }]} />
        </div>
        <div className="field">
          <label htmlFor="bench">Comparar con</label>
          <Select id="bench" name="benchmark" defaultValue={defaults?.benchmark ?? "SPY"}
            options={[{ value: "SPY", label: "S&P 500 (SPY)" }, { value: "QQQ", label: "Nasdaq 100 (QQQ)" }, { value: "ACWI", label: "Mundo (ACWI)" }, { value: "AGG", label: "Bonos EE.UU. (AGG)" }]} />
        </div>
      </div>
      {state?.error && <div className="error">{state.error}</div>}
      {state?.ok && <div className="notice">Cambios guardados.</div>}
      <button className="btn primary block" disabled={pending}>{pending ? "Guardando…" : submitLabel}</button>
    </form>
  );
}
