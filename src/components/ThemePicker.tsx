"use client";
import { useSyncExternalStore } from "react";
import { DEFAULT_THEME, readThemePref, saveThemePref, watchThemePref, type ThemePref } from "@/lib/theme";

const OPTIONS: { k: ThemePref; label: string }[] = [
  { k: "dark", label: "Oscuro" },
  { k: "light", label: "Claro" },
  { k: "auto", label: "Automático" },
];

/** Apariencia de la app en este dispositivo: oscuro (lo predeterminado), claro, o seguir al teléfono o la compu. */
export default function ThemePicker() {
  const pref = useSyncExternalStore(watchThemePref, readThemePref, () => DEFAULT_THEME);
  return (
    <section className="card stack">
      <div className="stack-sm">
        <h2 className="h2">Apariencia</h2>
        <span className="xs muted">La app viene en oscuro. “Automático” sigue el modo claro u oscuro de tu teléfono o computadora. Se guarda solo en este dispositivo.</span>
      </div>
      <div className="theme-opts" role="group" aria-label="Apariencia">
        {OPTIONS.map((o) => (
          <button key={o.k} type="button" className="theme-opt" aria-pressed={pref === o.k} onClick={() => saveThemePref(o.k)}>
            <span className="theme-swatch" aria-hidden="true">
              {o.k !== "dark" && <i className="l" />}
              {o.k !== "light" && <i className="d" />}
            </span>
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}
