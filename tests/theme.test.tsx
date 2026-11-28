// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ThemePicker from "@/components/ThemePicker";
import { THEME_BG, THEME_KEY, THEME_SCRIPT, readThemePref, resolveTheme } from "@/lib/theme";

/** Simula el modo del dispositivo ("light", "dark" o un navegador que no lo informa); `set` lo cambia con la app abierta. */
function system(mode: "light" | "dark" | "unknown") {
  const listeners: (() => void)[] = [];
  const mq = { matches: mode === "light", addEventListener: (_: string, cb: () => void) => listeners.push(cb), removeEventListener() {} };
  (window as unknown as { matchMedia: unknown }).matchMedia = mode === "unknown" ? undefined : (q: string) => (q.includes("light") ? mq : { ...mq, matches: !mq.matches });
  return { set(m: "light" | "dark") { mq.matches = m === "light"; listeners.forEach((cb) => cb()); } };
}
const theme = () => document.documentElement.dataset.theme;

beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.theme; });
afterEach(cleanup);

describe("modo claro u oscuro", () => {
  it("automático: claro solo si el dispositivo está en claro; una elección explícita gana", () => {
    expect(resolveTheme("auto", true)).toBe("light");
    expect(resolveTheme("auto", false)).toBe("dark");
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
  });

  it("quien nunca eligió, o tiene guardado algo que no se reconoce, queda en automático", () => {
    expect(readThemePref()).toBe("auto");
    localStorage.setItem(THEME_KEY, "violeta");
    expect(readThemePref()).toBe("auto");
  });

  it("sin elección: oscuro con el dispositivo en oscuro, y pinta la barra del navegador", () => {
    system("dark");
    const meta = document.createElement("meta");
    meta.name = "theme-color"; meta.content = THEME_BG.light;
    document.head.append(meta);
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("dark");
    expect(meta.content).toBe(THEME_BG.dark);
    meta.remove();
  });

  it("sin elección: claro con el dispositivo en claro", () => {
    system("light");
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("light");
  });

  it("sin elección y sin saber el modo del dispositivo: oscuro", () => {
    system("unknown");
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("dark");
  });

  it("el script respeta lo elegido aunque el dispositivo esté en el otro modo", () => {
    system("light");
    localStorage.setItem(THEME_KEY, "dark");
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("dark");
  });

  it("si el dispositivo cambia de modo con la app abierta, la app lo sigue", () => {
    const device = system("dark");
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("dark");
    device.set("light");
    expect(theme()).toBe("light");
  });

  it("el selector guarda la elección en el dispositivo y la aplica en el momento", () => {
    system("light");
    render(<ThemePicker />);
    expect(screen.getByRole("button", { name: "Automático" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Oscuro" }));
    expect(theme()).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(screen.getByRole("button", { name: "Oscuro" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Automático" }));
    expect(theme()).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
  });
});
