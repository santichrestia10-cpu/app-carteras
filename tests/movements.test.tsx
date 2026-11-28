// @vitest-environment jsdom
/** Movimientos: "Cargar orden" lee la captura y abre el formulario ya completo. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions", () => ({ addTransaction: vi.fn(async () => null), deleteTransaction: vi.fn() }));
vi.mock("@/lib/prepareFile", () => ({ prepareFile: async (file: File) => ({ file }) }));

import Movements from "../src/components/Movements";

let reply: { status: number; json: unknown };
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(reply.json), { status: reply.status, headers: { "content-type": "application/json" } })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mount = () => render(<Movements portfolioId="p1" currency="USD" transactions={[]} initialTicker="" />);
const chooseOrder = () => fireEvent.change(screen.getByLabelText("Cargar orden"), { target: { files: [new File(["img"], "orden.jpeg", { type: "image/jpeg" })] } });

describe("movimientos: cargar una orden", () => {
  it("el botón está a la vista, sin abrir nada antes", () => {
    mount();
    expect(screen.getByText("Cargar orden")).toBeTruthy();
    expect(screen.getByText("+ Agregar a mano")).toBeTruthy();
  });

  it("lee la captura y abre el formulario con los datos de la orden", async () => {
    reply = { status: 200, json: { transactions: [{ date: "2026-10-29", type: "buy", symbol: "NVDA", quantity: 10, price: 150, amount: -1500 }] } };
    mount();
    chooseOrder();
    expect(await screen.findByText("Completado desde la captura: revisá los datos y guardá.")).toBeTruthy();
    expect((document.getElementById("t-sym") as HTMLInputElement).value).toBe("NVDA");
    expect((document.getElementById("t-date") as HTMLInputElement).value).toBe("2026-10-29");
  });

  it("si la captura no se puede leer, muestra el motivo", async () => {
    reply = { status: 422, json: { error: "No encontramos una orden en esa imagen." } };
    mount();
    chooseOrder();
    expect(await screen.findByText("No encontramos una orden en esa imagen.")).toBeTruthy();
    expect(screen.queryByText("Agregar movimiento")).toBeNull();
  });
});
