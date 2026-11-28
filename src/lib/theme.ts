/**
 * Modo claro u oscuro.
 *
 * Regla de Jorge: la app es oscura (se ve mejor y contrastan más los colores), salvo que el dispositivo
 * esté en modo claro; ahí se muestra clara. Eso es "automático", lo predeterminado. En "Mi cuenta"
 * se puede fijar oscuro o claro.
 * La elección se guarda en el dispositivo (localStorage), no en la cuenta: el mismo usuario puede
 * querer oscuro en el celular y claro en la compu.
 *
 * El tema se aplica con `data-theme` en <html> (los colores están en globals.css). Lo pone un script
 * en <head> antes de que el navegador pinte, para que no haya un destello claro al abrir en oscuro.
 */
export type ThemePref = "auto" | "light" | "dark";
/** El tema de quien nunca eligió. */
export const DEFAULT_THEME: ThemePref = "auto";
export const THEME_KEY = "tema";
export const THEME_EVENT = "tema";
/** Fondo de cada tema: también pinta la barra del navegador o del teléfono. */
export const THEME_BG = { light: "#f4f5f7", dark: "#0b111c" } as const;

const isPref = (v: unknown): v is ThemePref => v === "auto" || v === "light" || v === "dark";

/** Qué tema corresponde: claro solo si se eligió claro o si, en automático, el dispositivo está en claro. Ante la duda, oscuro. */
export const resolveTheme = (pref: ThemePref, systemLight: boolean): "light" | "dark" =>
  pref === "light" || (pref === "auto" && systemLight) ? "light" : "dark";

/** Lo que eligió la persona en este dispositivo (el predeterminado si nunca eligió o no se puede leer). */
export function readThemePref(): ThemePref {
  try { const v = localStorage.getItem(THEME_KEY); return isPref(v) ? v : DEFAULT_THEME; } catch { return DEFAULT_THEME; }
}

/** Guarda la elección y la aplica en el momento. */
export function saveThemePref(pref: ThemePref) {
  try { if (pref === DEFAULT_THEME) localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, pref); } catch { /* sin almacenamiento: vale hasta recargar */ }
  applyTheme(pref);
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Pone el tema en la página. */
export function applyTheme(pref: ThemePref = readThemePref()) {
  const light = typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches;
  const theme = resolveTheme(pref, light);
  document.documentElement.dataset.theme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", THEME_BG[theme]));
}

/** Para los componentes que muestran la elección actual. */
export function watchThemePref(cb: () => void) {
  window.addEventListener(THEME_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(THEME_EVENT, cb); window.removeEventListener("storage", cb); };
}

/**
 * Script de <head>: aplica el tema antes del primer pintado y lo mantiene al día si cambia el modo
 * del dispositivo o si se elige otro tema en otra pestaña. Va en texto porque corre antes que React.
 */
export const THEME_SCRIPT = `(function(){var d=document.documentElement,m=window.matchMedia?window.matchMedia("(prefers-color-scheme: light)"):null;function a(){var p=null;try{p=localStorage.getItem("${THEME_KEY}")}catch(e){}var t=p==="light"?"light":p==="dark"?"dark":(m&&m.matches?"light":"dark");d.setAttribute("data-theme",t);var c=t==="dark"?"${THEME_BG.dark}":"${THEME_BG.light}",l=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<l.length;i++)l[i].setAttribute("content",c)}a();if(m){if(m.addEventListener)m.addEventListener("change",a);else if(m.addListener)m.addListener(a)}window.addEventListener("storage",function(e){if(!e.key||e.key==="${THEME_KEY}")a()});document.addEventListener("DOMContentLoaded",a)})()`;
