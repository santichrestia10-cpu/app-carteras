import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f }));
import { pickCryptoOrStock } from "../src/lib/prices";

const q = (price: number) => ({ price, changePct: 0.01, asOf: null });

describe("ETF de cripto vs. la cripto misma", () => {
  it("IBIT en Pershing: sin cotización en Binance, usa la de la bolsa", () => {
    expect(pickCryptoOrStock(undefined, q(26.59), 29.09, false)?.price).toBe(26.59);
  });
  it("en un exchange de cripto nunca usa un homónimo de la bolsa", () => {
    expect(pickCryptoOrStock(undefined, q(26.59), 29.09, true)).toBeUndefined();
  });
  it("con las dos cotizaciones gana la que se parece al precio del documento", () => {
    expect(pickCryptoOrStock(q(90000), q(41), 40, false)?.price).toBe(41); // BTC = Grayscale Mini Trust en un broker
    expect(pickCryptoOrStock(q(90000), q(41), 88000, false)?.price).toBe(90000); // BTC de verdad en una billetera
  });
});
