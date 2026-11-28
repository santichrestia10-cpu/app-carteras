"use client";
import { useSyncExternalStore } from "react";
import { DEFAULT_THEME, readThemePref, saveThemePref, watchThemePref, type ThemePref } from "@/lib/theme";

const OPTIONS: { k: ThemePref; label: string }[] = [
  { k: "auto", label: "Automático" },
  { k: "dark", label: "Oscuro" },
  { k: "light", label: "Claro" },
];

/** Apariencia de la app en este dispositivo: automático (oscuro, o claro si el dispositivo está en claro) o fijar uno de los dos. */
export default function ThemePicker() {
  const pref = useSyncExternalStore(watchThemePref, readThemePref, () => DEFAULT_THEME);
  return (
    <section className="card stack">
      <div className="stack-sm">
        <h2 className="h2">Apariencia</h2>
        <span className="xs muted">“Automático” muestra la app en oscuro, salvo que tu teléfono o computadora esté en modo claro. Se guarda solo en este dispositivo.</span>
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
