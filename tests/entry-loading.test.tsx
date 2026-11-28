// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import EntryLoading, { SplashOverlay } from "../src/components/EntryLoading";
import { SLOGAN } from "../src/lib/brand";

afterEach(cleanup);

describe("pantalla de carga", () => {
  it("al entrar muestra la portada con el lema; después, el esqueleto", () => {
    render(<EntryLoading />);
    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Cargando Carteras");
    expect(screen.getByText(SLOGAN)).toBeTruthy();
    cleanup();
    // Segunda espera en la misma visita (ej. al volver al inicio): sin portada.
    render(<EntryLoading />);
    expect(screen.queryByText(SLOGAN)).toBeNull();
    expect(screen.getByLabelText("Cargando")).toBeTruthy();
  });

  it("la portada que tapa la pantalla al abrir lleva el logo y el lema", () => {
    const { container } = render(<SplashOverlay />);
    expect(container.querySelector(".splash-overlay .splash-logo")).toBeTruthy();
    expect(container.textContent).toContain(SLOGAN);
  });

  it("el lema es corto", () => {
    expect(SLOGAN.length).toBeLessThanOrEqual(30);
  });
});
