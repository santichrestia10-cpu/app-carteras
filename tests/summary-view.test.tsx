// @vitest-environment jsdom
/** El resumen dibujado (lo comparten el resumen del momento y los reportes mensuales guardados). */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import SummaryView from "../src/components/SummaryView";
import type { SummaryFacts } from "../src/lib/summary";

const facts: SummaryFacts = {
  scope: "Patrimonio total", all: true, currency: "USD", generatedAt: "2026-12-01", total: 767347, dayChange: null, dayChangePct: null,
  contributions: 950000, net: -182653, netPct: -0.192, unrealized: null, unrealizedPct: null, cash: 96449, cashPct: 0.126, income: 0, taxes: 0, benchmark: null,
  composition: [{ key: "stock", label: "Acciones", value: 670898, weight: 0.874 }, { key: "cash", label: "Liquidez", value: 96449, weight: 0.126 }],
  top: [{ symbol: "NVDA", portfolio: "Raco en pershing", value: 116329, weight: 0.152, pnlPct: -0.27, dayPct: null }], positions: 9, portfolios: [], excluded: [],
};
afterEach(cleanup);

describe("resumen dibujado", () => {
  it("muestra el total, la lectura, las posiciones y los botones que le pasen", () => {
    render(<SummaryView facts={facts} text={{ headline: "Mes estable.", highlights: [{ title: "Concentración", text: "NVDA pesa 15%." }], watch: [] }} actions={<button>Descargar PDF</button>} />);
    expect(screen.getByText("US$ 767.347")).toBeTruthy();
    expect(screen.getByText("Mes estable.")).toBeTruthy();
    expect(screen.getByText("Concentración")).toBeTruthy();
    expect(screen.getByText("NVDA")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Descargar PDF" })).toBeTruthy();
  });

  it("un reporte guardado sin texto de IA igual muestra las cifras", () => {
    render(<SummaryView facts={facts} text={null} />);
    expect(screen.getByText("US$ 767.347")).toBeTruthy();
    expect(screen.getByText(/No se pudo generar la redacción con IA/)).toBeTruthy();
  });
});
