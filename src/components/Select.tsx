"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

export interface SelectOption { value: string; label: string }

/**
 * Desplegable de la app.
 *
 * En la compu (mouse) el menú del navegador se abre encima del campo y con el estilo del sistema, así
 * que acá se dibuja uno propio: se abre debajo del campo (o arriba si no hay lugar), con los colores de
 * la app, y se maneja con el teclado. En el celular se deja el selector del teléfono, que ya es cómodo.
 *
 * Siempre hay un <select> real: es el que viaja en los formularios (`name`) y el que se usa en el celular.
 */
const FINE = "(hover: hover) and (pointer: fine)";
const watchFine = (cb: () => void) => {
  if (typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(FINE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const isFine = () => typeof window.matchMedia === "function" && window.matchMedia(FINE).matches;

const ROW = 40;
const GAP = 6;
const MAX_H = 320;

interface Props {
  options: SelectOption[];
  /** Valor actual (controlado). Si falta, el componente lo lleva solo a partir de `defaultValue`. */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Para que el valor viaje en un formulario. */
  name?: string;
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
  /** Clases y estilo del campo (además de `select`). */
  className?: string;
  style?: React.CSSProperties;
  /** Clases y estilo del contenedor (para acomodarlo en una fila). */
  wrapClassName?: string;
  wrapStyle?: React.CSSProperties;
}

export default function Select({ options, value, defaultValue, onChange, name, id, disabled, className, style, wrapClassName, wrapStyle, ...rest }: Props) {
  const custom = useSyncExternalStore(watchFine, isFine, () => false);
  const [inner, setInner] = useState(defaultValue ?? options[0]?.value ?? "");
  const current = value ?? inner;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<React.CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const cls = `select${className ? ` ${className}` : ""}`;
  const selected = options.find((o) => o.value === current);

  function choose(v: string) {
    if (value === undefined) setInner(v);
    if (v !== current) onChange?.(v);
  }

  function show() {
    if (disabled || !btn.current) return;
    // El menú va debajo del campo; si no entra y arriba hay más lugar, va arriba.
    const r = btn.current.getBoundingClientRect();
    const h = Math.min(options.length * ROW + 14, MAX_H);
    const below = window.innerHeight - r.bottom - GAP - 8;
    const above = r.top - GAP - 8;
    const up = below < h && above > below;
    const onRight = r.left + r.width / 2 > window.innerWidth / 2;
    setPlace({
      ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }),
      ...(onRight ? { right: Math.max(8, window.innerWidth - r.right) } : { left: Math.max(8, r.left) }),
      minWidth: r.width,
      maxHeight: Math.max(120, Math.min(MAX_H, up ? above : below)),
      transformOrigin: up ? "bottom" : "top",
    });
    setActive(Math.max(0, options.findIndex((o) => o.value === current)));
    setOpen(true);
  }
  const hide = (focus = false) => { setOpen(false); if (focus) btn.current?.focus(); };

  // Se cierra al tocar afuera, al desplazar la página o al cambiar el tamaño de la ventana.
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const scrolled = (e: Event) => { if (!list.current?.contains(e.target as Node)) setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  // La opción resaltada siempre queda a la vista.
  useLayoutEffect(() => {
    if (!open) return;
    const el = list.current?.children[active] as HTMLElement | undefined;
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function onKey(e: React.KeyboardEvent) {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(); }
      return;
    }
    const last = options.length - 1;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(last, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(last); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (options[active]) choose(options[active].value); hide(true); }
    else if (e.key === "Escape") { e.preventDefault(); hide(true); }
    else if (e.key === "Tab") hide();
    else if (e.key.length === 1) {
      // Escribir una letra salta a la próxima opción que empieza con ella.
      const k = e.key.toLowerCase();
      const from = (active + 1) % options.length;
      const order = [...options.slice(from), ...options.slice(0, from)];
      const hit = order.find((o) => o.label.toLowerCase().startsWith(k));
      if (hit) setActive(options.indexOf(hit));
    }
  }

  return (
    <span className={`sel${wrapClassName ? ` ${wrapClassName}` : ""}`} style={wrapStyle}>
      <select id={custom ? undefined : id} name={name} className={cls} style={style} disabled={disabled} hidden={custom} tabIndex={custom ? -1 : undefined}
        aria-label={custom ? undefined : rest["aria-label"]} aria-hidden={custom || undefined} value={current} onChange={(e) => choose(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {custom && (
        <>
          <button ref={btn} type="button" id={id} className={`${cls} sel-btn`} style={style} disabled={disabled} role="combobox" aria-haspopup="listbox"
            aria-expanded={open} aria-controls={listId} aria-label={rest["aria-label"]} aria-activedescendant={open ? `${listId}-${active}` : undefined}
            data-open={open || undefined} onClick={() => (open ? hide() : show())} onKeyDown={onKey}>
            {selected?.label ?? ""}
          </button>
          {open && (
            <ul ref={list} id={listId} className="sel-list" role="listbox" style={place}>
              {options.map((o, i) => (
                <li key={o.value} id={`${listId}-${i}`} role="option" aria-selected={o.value === current} data-active={i === active || undefined}
                  onPointerMove={() => setActive(i)} onClick={() => { choose(o.value); hide(true); }}>
                  <span>{o.label}</span>
                  {o.value === current && (
                    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </span>
  );
}
