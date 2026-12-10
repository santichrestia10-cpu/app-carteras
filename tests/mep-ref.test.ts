import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f }));
import { mepFrom } from "../src/lib/prices";

const px = (al30: number, al30d: number) => new Map([["AL30", { price: al30, changePct: 0.007 }], ["AL30D", { price: al30d, changePct: 0.0065 }]]);

describe("dólar MEP de referencia", () => {
  it("usa el AL30 sobre el AL30D, como los brokers, y no la punta vendedora de dolarapi", async () => {
    const r = await mepFrom(px(84900, 51.21), 1674.4);
    expect(r.mep).toBeCloseTo(1657.88, 1);
    expect(r.changePct).toBeCloseTo(1.007 / 1.0065 - 1, 6);
  });
  it("si el cociente se aleja más de 5 % de dolarapi (punta rota), usa dolarapi", async () => {
    expect((await mepFrom(px(84900, 40), 1674.4)).mep).toBe(1674.4);
  });
  it("sin AL30, dolarapi; sin nada, null", async () => {
    expect((await mepFrom(new Map(), 1674.4)).mep).toBe(1674.4);
    expect((await mepFrom(new Map(), null)).mep).toBeNull();
  });
});
