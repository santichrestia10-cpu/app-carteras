// @vitest-environment jsdom
/** Posiciones en la compu: tabla ordenable, con el detalle que se abre debajo de la fila. */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions", () => ({ saveNote: vi.fn() }));
vi.mock("@/components/PositionChart", () => ({ default: () => <div>gráfico</div>, prefetchCharts: vi.fn() }));

import PositionsList from "../src/components/PositionsList";
import type { ValuedPosition } from "../src/lib/portfolio";

const pos = (symbol: string, value: number, pnlPct: number | null, over: Partial<ValuedPosition> = {}): ValuedPosition => ({
  symbol, name: `${symbol} Corp`, assetType: "stock", quantity: 10, costBasis: pnlPct == null ? null : value / (1 + pnlPct), currency: "USD",
  price: value / 10, value, pnl: pnlPct == null ? null : value - value / (1 + pnlPct), pnlPct, weight: value / 1000, changePct: 0.01, dayChange: value * 0.01, priceSource: "live", ...over,
} as ValuedPosition);
const POSITIONS = [pos("NVDA", 500, -0.2), pos("AAPL", 300, 0.5), pos("MSFT", 200, null)];

function wide(v: boolean) {
  (window as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: v, addEventListener() {}, removeEventListener() {} });
}
const mount = () => render(<PositionsList portfolioId="p1" currency="USD" positions={POSITIONS} notes={{}} tradeCounts={{ NVDA: 3 }} />);
const head = (name: RegExp) => within(screen.getByRole("table")).getByRole("button", { name });
const order = () => within(screen.getByRole("table")).getAllByRole("row").slice(1).map((r) => r.id.replace("fila-", "")).filter(Boolean);
afterEach(cleanup);

describe("posiciones en tabla (compu)", () => {
  it("arranca ordenada por valor y cada encabezado ordena por su columna", () => {
    wide(true);
    mount();
    expect(order()).toEqual(["NVDA", "AAPL", "MSFT"]);
    fireEvent.click(head(/^Activo/));
    expect(order()).toEqual(["AAPL", "MSFT", "NVDA"]);
    fireEvent.click(head(/^Resultado/));
    expect(order()).toEqual(["AAPL", "NVDA", "MSFT"]); // mejor resultado primero; sin costo, al final
    fireEvent.click(head(/^Resultado/));
    expect(order()).toEqual(["NVDA", "AAPL", "MSFT"]); // peor primero; sin costo sigue al final
  });

  it("al tocar una fila se abre el detalle debajo, una sola vez", () => {
    wide(true);
    mount();
    fireEvent.click(document.getElementById("fila-NVDA")!);
    expect(screen.getAllByText("gráfico")).toHaveLength(1);
    expect(screen.getByText("Operaciones (3)")).toBeTruthy();
    fireEvent.click(document.getElementById("fila-NVDA")!);
    expect(screen.queryByText("gráfico")).toBeNull();
  });

  it("el pie suma el valor de lo que se está viendo", () => {
    wide(true);
    mount();
    const foot = screen.getByText(/Total · 3 posiciones/).closest("tr")!;
    expect(foot.textContent).toContain("1.000");
    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "nv" } });
    expect(order()).toEqual(["NVDA"]);
  });

  it("en el celular el detalle se abre en la tarjeta", () => {
    wide(false);
    mount();
    fireEvent.click(document.getElementById("pos-AAPL")!.querySelector("button")!);
    expect(screen.getAllByText("gráfico")).toHaveLength(1);
    expect(document.getElementById("pos-AAPL")!.textContent).toContain("gráfico");
  });
});
