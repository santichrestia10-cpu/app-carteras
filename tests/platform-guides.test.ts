import { describe, expect, it } from "vitest";
import { findGuide, GUIDES, PLATFORM_NAMES } from "../src/lib/platformGuides";

describe("guía de carga por plataforma", () => {
  it("reconoce la plataforma por nombre o alias, sin importar mayúsculas", () => {
    expect(findGuide("Interactive Brokers")?.name).toBe("Interactive Brokers");
    expect(findGuide("interactive bk")?.name).toBe("Interactive Brokers");
    expect(findGuide("IBKR")?.name).toBe("Interactive Brokers");
    expect(findGuide("pershing")?.name).toBe("Pershing");
    expect(findGuide("NetXInvestor")?.name).toBe("Pershing");
    expect(findGuide("IOL")?.name).toBe("InvertirOnline");
    expect(findGuide("Cocos")?.name).toBe("Cocos Capital");
  });

  it("sin plataforma o con una desconocida no inventa una guía", () => {
    expect(findGuide(null)).toBeNull();
    expect(findGuide("")).toBeNull();
    expect(findGuide("Banco")).toBeNull();
    expect(findGuide("Mi broker de barrio")).toBeNull();
  });

  it("cada guía tiene un solo archivo obligatorio, portal y links seguros", () => {
    for (const g of GUIDES) {
      expect(g.files.filter((f) => f.required), g.name).toHaveLength(1);
      expect(g.files[0].required, g.name).toBe(true);
      expect(g.portal, g.name).toMatch(/^https:\/\//);
      for (const f of g.files) {
        if (f.url) expect(f.url, `${g.name} · ${f.name}`).toMatch(/^https:\/\//);
        expect(f.where, `${g.name} · ${f.name}`).toBeTruthy();
      }
    }
    expect(PLATFORM_NAMES).toContain("Inviu");
  });

  it("Interactive Brokers: un solo archivo, con link directo a los extractos", () => {
    const g = findGuide("Interactive Brokers")!;
    expect(g.files).toHaveLength(1);
    expect(g.files[0].url).toContain("RM_STATEMENTS");
  });
});
