"use client";
import { useSyncExternalStore } from "react";
import { readThemePref, saveThemePref, watchThemePref, type ThemePref } from "@/lib/theme";

const OPTIONS: { k: ThemePref; label: string }[] = [
  { k: "auto", label: "Automático" },
  { k: "light", label: "Claro" },
  { k: "dark", label: "Oscuro" },
];

/** Apariencia de la app en este dispositivo: seguir al teléfono o la compu, o fijar claro u oscuro. */
export default function ThemePicker() {
  const pref = useSyncExternalStore(watchThemePref, readThemePref, () => "auto" as ThemePref);
  return (
    <section className="card stack">
      <div className="stack-sm">
        <h2 className="h2">Apariencia</h2>
        <span className="xs muted">“Automático” sigue el modo claro u oscuro de tu teléfono o computadora. Se guarda solo en este dispositivo.</span>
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
