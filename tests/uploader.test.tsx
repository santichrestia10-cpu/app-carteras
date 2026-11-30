// @vitest-environment jsdom
/**
 * Pantalla de carga: se simulan el servidor y el almacenamiento para probar el
 * recorrido completo (elegir archivos → leer cada uno → revisar → confirmar) y
 * cada forma en que puede fallar.
 */
import { webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn(), refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
const upload = vi.fn();
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ storage: { from: () => ({ upload }) } }) }));

import Uploader from "../src/components/Uploader";

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

type Call = { url: string; body: Record<string, unknown> | FormData };
let calls: Call[] = [];
let handler: (c: Call) => { status?: number; json: unknown } | Promise<{ status?: number; json: unknown }>;

const summary = (id: string, over: Record<string, unknown> = {}) => ({ id, fileName: "f", kind: "holdings", method: "tabular", warnings: [], failed: null, holdings: 2, transactions: 0, asOf: "2026-11-20", cached: false, ...over });
const analysis = (ids: string[]) => ({
  documents: ids.map((id) => summary(id)), history: [], previousAsOf: null, total: 4550, previous: null,
  batch: { platform: "Pershing", currency: "USD", asOf: "2026-11-20", cash: 0, holdings: [{ symbol: "AAPL", assetType: "stock", quantity: 10, price: 230, marketValue: 2300 }, { symbol: "MSFT", assetType: "stock", quantity: 5, price: 450, marketValue: 2250 }], transactions: [] },
  reconciliation: { newTransactions: [{ date: "2026-11-03", type: "buy", symbol: "AAPL", amount: -2250 }], duplicates: 0, issues: [] },
});

/** Servidor simulado normal: pide subir, lee, combina y confirma. */
const happy = (c: Call) => {
  if (c.url.endsWith("/archivo")) {
    if (c.body instanceof FormData) return { json: summary("11111111-1111-4111-8111-111111111111") };
    if (!c.body.path) return { json: { need: true, uploadPath: `u/p/${c.body.name}` } };
    return { json: summary(String(c.body.name).startsWith("mov") ? "22222222-2222-4222-8222-222222222222" : "11111111-1111-4111-8111-111111111111", String(c.body.name).startsWith("mov") ? { kind: "transactions", holdings: 0, transactions: 7, method: "ai" } : {}) };
  }
  if (c.url.endsWith("/combinar")) return { json: analysis(c.body instanceof FormData ? [] : (c.body.documentIds as string[])) };
  if (c.url.endsWith("/confirmar")) return { json: { saved: 1, snapshot: true } };
  return { status: 404, json: { error: "?" } };
};

beforeEach(() => {
  calls = []; handler = happy; push.mockReset(); refresh.mockReset(); upload.mockReset(); upload.mockResolvedValue({ data: {}, error: null });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body instanceof FormData ? init.body : JSON.parse(String(init.body));
    const call = { url: String(url), body };
    calls.push(call);
    const r = await handler(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const f = (name: string, content = "contenido " + name, type = "") => new File([content], name, { type });
const choose = (...files: File[]) => fireEvent.change(document.getElementById("archivos")!, { target: { files } });
const to = (suffix: string) => calls.filter((c) => c.url.endsWith(suffix));
const mount = () => render(<Uploader portfolioId="p1" currency="USD" aiEnabled />);

describe("pantalla de carga", () => {
  it("lee cada archivo por separado, los combina y confirma", async () => {
    mount();
    choose(f("holdings.xlsx"), f("movimientos.pdf", "pdf", "application/pdf"));
    await screen.findByText("Lo que encontramos");
    expect(upload).toHaveBeenCalledTimes(2);
    expect(to("/archivo")).toHaveLength(4); // por archivo: consulta de caché + lectura
    expect(to("/combinar")).toHaveLength(1);
    expect((to("/combinar")[0].body as { documentIds: string[] }).documentIds).toHaveLength(2);
    expect(screen.getByText(/7 movimientos · leído con IA/)).toBeTruthy();
    expect(screen.getByText("Ver posiciones (2)")).toBeTruthy();
    fireEvent.click(screen.getByText("Confirmar y actualizar cartera"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/carteras/p1"));
    const sent = to("/confirmar")[0].body as { documentIds: string[]; kinds: string[]; batch: { asOf: string } };
    expect(sent.documentIds).toHaveLength(2);
    expect(sent.batch.asOf).toBe("2026-11-20");
  });

  it("un archivo ya leído antes no se vuelve a subir", async () => {
    handler = (c) => (c.url.endsWith("/archivo") ? { json: summary("11111111-1111-4111-8111-111111111111", { cached: true }) } : happy(c));
    mount();
    choose(f("holdings.xlsx"));
    await screen.findByText("Lo que encontramos");
    expect(upload).not.toHaveBeenCalled();
    expect(to("/archivo")).toHaveLength(1);
    expect(screen.getByText(/ya leído antes/)).toBeTruthy();
  });

  it("si falla el almacenamiento, manda el archivo directo", async () => {
    upload.mockResolvedValue({ data: null, error: { message: "sin permiso" } });
    mount();
    choose(f("holdings.xlsx"));
    await screen.findByText("Lo que encontramos");
    const direct = to("/archivo").filter((c) => c.body instanceof FormData);
    expect(direct).toHaveLength(1);
    expect((direct[0].body as FormData).get("file")).toBeInstanceOf(File);
  });

  it("un archivo que no se puede leer muestra el motivo y deja seguir con el resto", async () => {
    handler = (c) => (c.url.endsWith("/archivo") && !(c.body instanceof FormData) && c.body.path && String(c.body.name).includes("viejo")
      ? { json: summary("33333333-3333-4333-8333-333333333333", { kind: "unknown", failed: "Es un Excel de formato antiguo (.xls). Guardalo como .xlsx.", holdings: 0 }) } : happy(c));
    mount();
    choose(f("holdings.xlsx"), f("viejo.xls"));
    await screen.findByText("Lo que encontramos");
    expect(screen.getByText(/formato antiguo/)).toBeTruthy();
    expect(screen.getByText(/Un archivo no se pudo leer/)).toBeTruthy();
    expect((to("/combinar").at(-1)!.body as { documentIds: string[] }).documentIds).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(screen.getByText("Reintentar")).toBeTruthy();
  });

  it("reintentar un archivo que falló por un corte lo vuelve a leer", async () => {
    let fail = true;
    handler = (c) => (c.url.endsWith("/archivo") && fail ? { status: 500, json: { error: "El servicio de lectura está saturado en este momento. Probá de nuevo en un minuto." } } : happy(c));
    mount();
    choose(f("holdings.xlsx"));
    await screen.findByText(/saturado/);
    expect(screen.queryByText("Lo que encontramos")).toBeNull();
    expect(screen.getByText(/Ningún archivo se pudo leer/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByText("Reintentar"));
    await screen.findByText("Lo que encontramos");
  });

  it("si la sesión venció, lo dice y ofrece volver a ingresar", async () => {
    handler = () => ({ status: 401, json: { error: "Tu sesión venció. Volvé a ingresar.", code: "sesion" } });
    mount();
    choose(f("holdings.xlsx"));
    await screen.findByText("Ingresar de nuevo");
    expect(screen.queryByText("Reintentar")).toBeNull();
  });

  it("archivo vacío y archivo repetido se avisan sin llamar al servidor", async () => {
    mount();
    choose(new File([], "vacio.xlsx"));
    await screen.findByText(/está vacío/);
    expect(calls).toHaveLength(0);
    const same = f("holdings.xlsx");
    choose(same);
    await screen.findByText("Lo que encontramos");
    const n = to("/archivo").length;
    choose(f("holdings.xlsx"));
    await screen.findByText(/ya estaba en la lista/);
    expect(to("/archivo")).toHaveLength(n);
  });

  it("si falla el guardado, avisa y deja reintentar sin perder nada", async () => {
    let fail = true;
    handler = (c) => (c.url.endsWith("/confirmar") && fail ? { status: 500, json: { error: "No se pudo guardar. No se cambió nada en la cartera: probá de nuevo." } } : happy(c));
    mount();
    choose(f("holdings.xlsx"));
    await screen.findByText("Lo que encontramos");
    fireEvent.click(screen.getByText("Confirmar y actualizar cartera"));
    await screen.findByText(/No se cambió nada/);
    expect(push).not.toHaveBeenCalled();
    fail = false;
    fireEvent.click(screen.getByText("Confirmar y actualizar cartera"));
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it("al quitar un archivo se vuelve a combinar con los que quedan", async () => {
    mount();
    choose(f("holdings.xlsx"), f("movimientos.pdf", "pdf", "application/pdf"));
    await screen.findByText("Lo que encontramos");
    fireEvent.click(screen.getAllByText("Quitar")[1]);
    await waitFor(() => expect(to("/combinar")).toHaveLength(2));
    expect((to("/combinar")[1].body as { documentIds: string[] }).documentIds).toEqual(["11111111-1111-4111-8111-111111111111"]);
  });

  it("archivos de cuentas distintas: no deja confirmar hasta elegir cuáles van", async () => {
    const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
    handler = (c) => {
      if (c.url.endsWith("/combinar") && !(c.body instanceof FormData)) {
        const ids = c.body.documentIds as string[];
        const mixed = ids.length === 2 ? [
          { documentIds: [A], files: ["holdings.xlsx"], symbols: ["NU", "MSFT"], platform: "Interactive Brokers", asOf: "2026-11-26" },
          { documentIds: [B], files: ["movimientos.pdf"], symbols: ["NVDA", "MU"], platform: null, asOf: "2026-11-27" },
        ] : [];
        return { json: { ...analysis(ids), accounts: mixed } };
      }
      return happy(c);
    };
    mount();
    choose(f("holdings.xlsx"), f("movimientos.pdf", "pdf", "application/pdf"));
    await screen.findByText(/parecen de cuentas distintas/);
    expect(screen.queryByText("Confirmar y actualizar cartera")).toBeNull();
    expect(screen.queryByText("Lo que encontramos")).toBeNull();
    fireEvent.click(screen.getAllByText("Usar solo este archivo")[0]);
    await screen.findByText("Lo que encontramos");
    expect(screen.queryByText(/parecen de cuentas distintas/)).toBeNull();
    expect(screen.queryByText("movimientos.pdf")).toBeNull();
    expect((to("/combinar").at(-1)!.body as { documentIds: string[] }).documentIds).toEqual([A]);
    expect(screen.getByText("Confirmar y actualizar cartera")).toBeTruthy();
  });

  it("cuentas distintas: se puede seguir con todos si son de la misma", async () => {
    handler = (c) => (c.url.endsWith("/combinar") && !(c.body instanceof FormData)
      ? { json: { ...analysis(c.body.documentIds as string[]), accounts: [{ documentIds: ["a"], files: ["x"], symbols: [], platform: null, asOf: null }, { documentIds: ["b"], files: ["y"], symbols: [], platform: null, asOf: null }] } }
      : happy(c));
    mount();
    choose(f("holdings.xlsx"), f("movimientos.pdf", "pdf", "application/pdf"));
    fireEvent.click(await screen.findByText(/Son de la misma cuenta/));
    expect(await screen.findByText("Confirmar y actualizar cartera")).toBeTruthy();
  });

  describe("captura de una orden (movimientos sin tenencias)", () => {
    const order = { date: "2026-10-29", type: "buy", symbol: "NVDA", quantity: 10, price: 150, amount: -1500 };
    const orderAnalysis = (isNew: boolean) => ({
      documents: [summary("33333333-3333-4333-8333-333333333333", { kind: "transactions", holdings: 0, transactions: 1, method: "ai", asOf: null })],
      history: [], previousAsOf: null, total: null, previous: null,
      batch: { platform: null, currency: "USD", asOf: null, cash: null, holdings: [], transactions: [order] },
      reconciliation: { newTransactions: isNew ? [order] : [], duplicates: isNew ? 0 : 1, issues: [] },
    });

    it("la muestra como orden y la guarda en Movimientos", async () => {
      handler = (c) => (c.url.endsWith("/combinar") ? { json: orderAnalysis(true) } : happy(c));
      mount();
      choose(f("orden.jpeg", "img", "image/jpeg"));
      expect(await screen.findByText("Detectamos una orden de compra")).toBeTruthy();
      expect(screen.getByText("Compra · NVDA")).toBeTruthy();
      expect(screen.getByText("Nueva")).toBeTruthy();
      expect(screen.queryByText("Lo que encontramos")).toBeNull();
      fireEvent.click(screen.getByText("Guardar en Movimientos"));
      await waitFor(() => expect(push).toHaveBeenCalledWith("/carteras/p1/movimientos"));
    });

    it("si ya estaba cargada lo dice sin error y lleva a verla en Movimientos", async () => {
      handler = (c) => (c.url.endsWith("/combinar") ? { json: orderAnalysis(false) } : happy(c));
      mount();
      choose(f("orden.jpeg", "img", "image/jpeg"));
      expect(await screen.findByText("Ya cargada")).toBeTruthy();
      expect(screen.getByText(/Ya tenías cargada esta orden/)).toBeTruthy();
      expect(screen.queryByText(/No hay nada nuevo para guardar en estos archivos/)).toBeNull();
      expect(screen.queryByText("Guardar en Movimientos")).toBeNull();
      expect(screen.getByText("Ver en Movimientos").getAttribute("href")).toBe("/carteras/p1/movimientos?ticker=NVDA");
    });
  });

  describe("veredicto de la revisión", () => {
    it("si todo cierra lo dice arriba, con el resumen, y las notas de la app quedan plegadas", async () => {
      handler = (c) => (c.url.endsWith("/combinar")
        ? { json: { ...analysis(["11111111-1111-4111-8111-111111111111"]), notes: ["Se completaron movimientos que el reporte no detalla."],
            documents: [summary("11111111-1111-4111-8111-111111111111", { warnings: ["Leído con IA: revisá los números antes de confirmar.", "Se ignoraron 2 fila(s) repetidas."] })] } }
        : happy(c));
      mount();
      choose(f("holdings.xlsx"));
      expect(await screen.findByText("Todo cierra")).toBeTruthy();
      expect(screen.getByText(/US\$ 4\.550 al 20\/11\/2026 · 2 posiciones · 1 movimientos nuevos\. Podés confirmar\./)).toBeTruthy();
      // Las notas informativas no cuentan y van plegadas.
      expect(screen.getByText("2 notas de la lectura")).toBeTruthy();
      expect(screen.getByText("Ajustes que hizo la app")).toBeTruthy();
    });

    it("cuenta lo que pide una decisión", async () => {
      handler = (c) => (c.url.endsWith("/combinar")
        ? { json: { ...analysis(["11111111-1111-4111-8111-111111111111"]), otherPortfolio: true,
            documents: [summary("11111111-1111-4111-8111-111111111111", { warnings: ["La planilla se leyó con dudas: revisá bien los datos antes de confirmar."] })] } }
        : happy(c));
      mount();
      choose(f("holdings.xlsx"));
      expect(await screen.findByText("Revisá 2 cosas antes de confirmar")).toBeTruthy();
      expect(screen.queryByText("Todo cierra")).toBeNull();
      expect(screen.getByText("La planilla se leyó con dudas: revisá bien los datos antes de confirmar.")).toBeTruthy();
    });
  });
});
