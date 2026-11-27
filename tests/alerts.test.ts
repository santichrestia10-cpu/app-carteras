import { describe, expect, it } from "vitest";
import { evaluate, type AlertRow, type Market } from "../src/lib/alerts";

const base = { portfolio_id: "p", owner: "u", active: true, triggered_at: null } as const;
const m: Market = { currency: "USD", portfolioName: "Raco", total: 1000, dayChange: -40, dayChangePct: -0.04,
  positions: { MSFT: { price: 455, changePct: 0.012 }, NVDA: { price: 140, changePct: -0.061 } } };

describe("alertas", () => {
  it("precio que sube o baja a un valor", () => {
    const a: AlertRow[] = [
      { ...base, id: "1", kind: "price_above", symbol: "MSFT", threshold: 450 },
      { ...base, id: "2", kind: "price_above", symbol: "MSFT", threshold: 500 },
      { ...base, id: "3", kind: "price_below", symbol: "NVDA", threshold: 145 },
    ];
    const f = evaluate(a, m);
    expect(f.map((x) => x.alert.id)).toEqual(["1", "3"]);
    expect(f[0].deactivate).toBe(true);
    expect(f[0].title).toContain("MSFT llegó a");
  });
  it("variación del día, una vez por día", () => {
    const now = new Date("2026-11-27T15:00:00Z");
    const a: AlertRow[] = [
      { ...base, id: "4", kind: "day_move", symbol: "NVDA", threshold: 5 },
      { ...base, id: "5", kind: "day_move", symbol: null, threshold: 3 },
      { ...base, id: "6", kind: "day_move", symbol: null, threshold: 3, triggered_at: "2026-11-27T14:00:00Z" },
      { ...base, id: "7", kind: "day_move", symbol: "MSFT", threshold: 2 },
    ];
    const f = evaluate(a, m, now);
    expect(f.map((x) => x.alert.id)).toEqual(["4", "5"]);
    expect(f[1].title).toBe("Raco: −4,0% hoy");
    expect(f.every((x) => !x.deactivate)).toBe(true);
  });
});
