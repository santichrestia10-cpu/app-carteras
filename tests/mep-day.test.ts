import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { withCashFx, value } from "../src/lib/portfolio";
import { usdChange } from "../src/lib/prices";

describe("variación del día con el dólar MEP", () => {
  it("un activo en pesos: suma la variación en pesos y la del MEP", () => {
    // +1,59 % en pesos y el MEP sube 0,22 %: en dólares, +1,37 %.
    expect(usdChange(0.0159, (1.0159 / 1.0137) - 1)).toBeCloseTo(0.0137, 6);
    expect(usdChange(0.01, null)).toBe(0.01);
    expect(usdChange(null, 0.01)).toBeNull();
  });

  it("los pesos en la cuenta pierden dólares si el MEP sube", () => {
    const v = value({ positions: [], cash: 1000, realized: 0, asOf: null }, {});
    const out = withCashFx(v, 1000, 0.01);
    expect(out.dayChange).toBeCloseTo(-10, 6);
    expect(out.dayChangePct).toBeCloseTo(-10 / 1010, 6);
    expect(withCashFx(v, 0, 0.01)).toBe(v);
    expect(withCashFx(v, 1000, null)).toBe(v);
  });
});
