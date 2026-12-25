import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f }));
import { mepFrom } from "../src/lib/prices";

type P = Map<string, { price: number; changePct: number | null; bid?: number; ask?: number }>;
const px = (o: Record<string, number>): P => new Map(Object.entries(o).map(([k, v]) => [k, { price: v, changePct: 0.001 }]));

describe("dólar MEP de referencia", () => {
  it("usa el AL30 sobre el AL30D, como los brokers", async () => {
    expect((await mepFrom(px({ AL30: 84900, AL30D: 51.21 }), 1674.4)).mep).toBeCloseTo(1657.88, 1);
  });
  it("feriado del 25/12: dolarapi con puntas abiertas (venta 1.928,8) no pisa al AL30", async () => {
    const r = await mepFrom(px({ AL30: 88550, AL30D: 53.19, GD30: 91660, GD30D: 55.86 }), 1928.8);
    expect(r.mep).toBeCloseTo(1664.8, 0);
  });
  it("con puntas, como Inviu: compradora del AL30 sobre vendedora del AL30D", async () => {
    const m: P = new Map([["AL30", { price: 88550, changePct: 0.0028, bid: 87600, ask: 89000 }], ["AL30D", { price: 53.19, changePct: 0.0002, bid: 52.95, ask: 53.5 }]]);
    expect((await mepFrom(m, 1928.8)).mep).toBeCloseTo(1637.38, 2);
  });
  it("si AL30 y GD30 no coinciden, el más cercano a dolarapi", async () => {
    expect((await mepFrom(px({ AL30: 84900, AL30D: 30, GD30: 91660, GD30D: 55.86 }), 1650)).mep).toBeCloseTo(1640.9, 0);
  });
  it("sin bonos, dolarapi; sin nada, null", async () => {
    expect((await mepFrom(new Map(), 1674.4)).mep).toBe(1674.4);
    expect((await mepFrom(new Map(), null)).mep).toBeNull();
  });
});
