// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Select from "@/components/Select";

const OPTIONS = [{ value: "value", label: "Mayor valor" }, { value: "pct_asc", label: "Peor resultado %" }, { value: "az", label: "A-Z" }];

/** Simula una compu (mouse) o un celular (táctil). */
function device(kind: "compu" | "celular") {
  (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: kind === "compu", addEventListener() {}, removeEventListener() {} });
}
afterEach(cleanup);

describe("desplegable", () => {
  it("en el celular usa el selector del teléfono", () => {
    device("celular");
    const onChange = vi.fn();
    render(<Select aria-label="Ordenar" options={OPTIONS} value="value" onChange={onChange} />);
    const native = screen.getByRole("combobox", { name: "Ordenar" }) as HTMLSelectElement;
    expect(native.tagName).toBe("SELECT");
    fireEvent.change(native, { target: { value: "az" } });
    expect(onChange).toHaveBeenCalledWith("az");
  });

  it("en la compu abre un menú propio, marca la opción elegida y avisa el cambio", () => {
    device("compu");
    const onChange = vi.fn();
    render(<Select aria-label="Ordenar" options={OPTIONS} value="value" onChange={onChange} />);
    const button = screen.getByRole("combobox", { name: "Ordenar" });
    expect(button.tagName).toBe("BUTTON");
    expect(button.textContent).toBe("Mayor valor");
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.click(button);
    expect(screen.getByRole("option", { name: "Mayor valor" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "Peor resultado %" }));
    expect(onChange).toHaveBeenCalledWith("pct_asc");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("el menú queda debajo del campo, no encima", () => {
    device("compu");
    render(<Select aria-label="Ordenar" options={OPTIONS} value="value" />);
    const button = screen.getByRole("combobox", { name: "Ordenar" });
    button.getBoundingClientRect = () => ({ top: 100, bottom: 140, left: 20, right: 220, width: 200, height: 40, x: 20, y: 100, toJSON() {} });
    fireEvent.click(button);
    expect(screen.getByRole("listbox").style.top).toBe("146px");
  });

  it("si abajo no hay lugar, el menú se abre hacia arriba", () => {
    device("compu");
    render(<Select aria-label="Ordenar" options={OPTIONS} value="value" />);
    const button = screen.getByRole("combobox", { name: "Ordenar" });
    const top = window.innerHeight - 60;
    button.getBoundingClientRect = () => ({ top, bottom: top + 40, left: 20, right: 220, width: 200, height: 40, x: 20, y: top, toJSON() {} });
    fireEvent.click(button);
    const list = screen.getByRole("listbox");
    expect(list.style.top).toBe("");
    expect(list.style.bottom).toBe("66px");
  });

  it("se maneja con el teclado y se cierra con Escape o tocando afuera", () => {
    device("compu");
    const onChange = vi.fn();
    render(<div><Select aria-label="Ordenar" options={OPTIONS} value="value" onChange={onChange} /><p>afuera</p></div>);
    const button = screen.getByRole("combobox", { name: "Ordenar" });

    fireEvent.keyDown(button, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(button, { key: "ArrowDown" });
    fireEvent.keyDown(button, { key: "ArrowDown" });
    fireEvent.keyDown(button, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("az");

    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByText("afuera"));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("dentro de un formulario manda el valor elegido", () => {
    device("compu");
    const { container } = render(<form><Select aria-label="Moneda" name="base_currency" defaultValue="USD" options={[{ value: "USD", label: "Dólares (USD)" }, { value: "ARS", label: "Pesos (ARS)" }]} /></form>);
    const form = container.querySelector("form")!;
    expect(new FormData(form).get("base_currency")).toBe("USD");
    fireEvent.click(screen.getByRole("combobox", { name: "Moneda" }));
    fireEvent.click(screen.getByRole("option", { name: "Pesos (ARS)" }));
    expect(new FormData(form).get("base_currency")).toBe("ARS");
    expect(screen.getByRole("combobox", { name: "Moneda" }).textContent).toBe("Pesos (ARS)");
  });
});
