// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ThemePicker from "@/components/ThemePicker";
import { THEME_BG, THEME_KEY, THEME_SCRIPT, readThemePref, resolveTheme } from "@/lib/theme";

/** Simula el modo del dispositivo; `set` lo cambia con la app abierta. */
function system(dark: boolean) {
  const listeners: (() => void)[] = [];
  const mq = { matches: dark, addEventListener: (_: string, cb: () => void) => listeners.push(cb), removeEventListener() {} };
  (window as unknown as { matchMedia: unknown }).matchMedia = () => mq;
  return { set(v: boolean) { mq.matches = v; listeners.forEach((cb) => cb()); } };
}
const theme = () => document.documentElement.dataset.theme;

beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.theme; });
afterEach(cleanup);

describe("modo claro u oscuro", () => {
  it("automático sigue al dispositivo; una elección explícita gana", () => {
    expect(resolveTheme("auto", true)).toBe("dark");
    expect(resolveTheme("auto", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("quien nunca eligió, o tiene guardado algo que no se reconoce, ve la app en oscuro", () => {
    expect(readThemePref()).toBe("dark");
    localStorage.setItem(THEME_KEY, "violeta");
    expect(readThemePref()).toBe("dark");
  });

  it("el script de entrada deja la app oscura aunque el dispositivo esté en claro, y pinta la barra del navegador", () => {
    system(false);
    const meta = document.createElement("meta");
    meta.name = "theme-color"; meta.content = THEME_BG.light;
    document.head.append(meta);
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("dark");
    expect(meta.content).toBe(THEME_BG.dark);
    meta.remove();
  });

  it("el script respeta lo elegido", () => {
    system(true);
    localStorage.setItem(THEME_KEY, "light");
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("light");
  });

  it("en automático, si el dispositivo cambia de modo con la app abierta, la app lo sigue", () => {
    const device = system(false);
    localStorage.setItem(THEME_KEY, "auto");
    new Function(THEME_SCRIPT)();
    expect(theme()).toBe("light");
    device.set(true);
    expect(theme()).toBe("dark");
  });

  it("el selector guarda la elección en el dispositivo y la aplica en el momento", () => {
    system(false);
    render(<ThemePicker />);
    expect(screen.getByRole("button", { name: "Oscuro" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Claro" }));
    expect(theme()).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(screen.getByRole("button", { name: "Claro" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Automático" }));
    expect(theme()).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("auto");

    fireEvent.click(screen.getByRole("button", { name: "Oscuro" }));
    expect(theme()).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
  });
});
