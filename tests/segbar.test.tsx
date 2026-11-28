// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SegBar from "../src/components/SegBar";

afterEach(cleanup);

const segments = [
  { key: "stock", label: "Acciones", weight: 0.62, color: "#1e40af", detail: "US$ 467.000" },
  { key: "preferred", label: "Acciones preferidas", weight: 0.13, color: "#6d83d9", detail: "US$ 99.000" },
  { key: "cash", label: "Liquidez", weight: 0.25, color: "#9ca3af", detail: "US$ 188.000" },
  { key: "none", label: "Vacío", weight: 0, color: "#000" },
];

/** Simula un toque a cierta altura de la barra (jsdom no calcula tamaños). */
function tapAt(fraction: number) {
  const hit = screen.getByRole("button");
  hit.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 26, right: 200, bottom: 26, x: 0, y: 0, toJSON: () => ({}) });
  // Responde al apoyar el dedo; el clic que le sigue no debe abrir la tarjeta.
  fireEvent.pointerDown(hit, { clientX: fraction * 200 });
  fireEvent.click(hit, { clientX: fraction * 200 });
}

describe("barra de composición", () => {
  it("al tocar un tramo dice qué es, cuánto pesa y cuánto vale; al tocarlo de nuevo se cierra", () => {
    render(<SegBar segments={segments} />);
    expect(screen.queryByRole("status")).toBeNull();
    tapAt(0.7);
    expect(screen.getByRole("status").textContent).toBe("Acciones preferidas13,0% · US$ 99.000");
    tapAt(0.1);
    expect(screen.getByRole("status").textContent).toContain("Acciones62,0%");
    tapAt(0.1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("dentro de una tarjeta que es un link, el toque no la abre", () => {
    const open = vi.fn();
    render(<a href="/carteras/1" onClick={open}><SegBar segments={segments} /></a>);
    tapAt(0.9);
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("Liquidez");
  });

  it("con el mouse aparece al pasar por encima y se va al salir, salvo que se la haya fijado con un clic", () => {
    render(<SegBar segments={segments} />);
    const hit = screen.getByRole("button");
    hit.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 26, right: 200, bottom: 26, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerMove(hit, { clientX: 140, pointerType: "mouse" });
    expect(screen.getByRole("status").textContent).toContain("Acciones preferidas");
    fireEvent.pointerLeave(hit, { pointerType: "mouse" });
    expect(screen.queryByRole("status")).toBeNull();
    tapAt(0.9);
    fireEvent.pointerLeave(hit, { pointerType: "mouse" });
    expect(screen.getByRole("status").textContent).toContain("Liquidez");
  });

  it("se cierra al tocar afuera y describe todo para lectores de pantalla", () => {
    render(<div><SegBar segments={segments} /><p>otra cosa</p></div>);
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain("Acciones 62,0%, Acciones preferidas 13,0%, Liquidez 25,0%");
    tapAt(0.1);
    fireEvent.pointerDown(screen.getByText("otra cosa"));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
