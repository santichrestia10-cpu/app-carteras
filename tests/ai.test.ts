import { beforeEach, describe, expect, it, vi } from "vitest";

// Se simula la API de IA para probar reintentos, partes y errores sin gastar ni depender de la red.
const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));

const reply = (obj: unknown, stop = "end_turn") => ({ stop_reason: stop, content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj) }] });
const doc = (txs: unknown[] = [], holdings: unknown[] = []) => ({ kind: txs.length ? "transactions" : "holdings", currency: "USD", holdings, transactions: txs, warnings: [] });
const tx = (date: string, symbol: string) => ({ date, type: "buy", symbol, quantity: 1, amount: -10 });

beforeEach(() => { create.mockReset(); process.env.ANTHROPIC_API_KEY = "test"; });

describe("lectura con IA (API simulada)", () => {
  it("si la respuesta llega con JSON inválido, reintenta", async () => {
    const { extractWithAi } = await import("../src/lib/import/ai");
    create.mockResolvedValueOnce(reply('{"kind":"transactions","transactions":[{"date":"2026-01-0')).mockResolvedValueOnce(reply(doc([tx("2026-01-05", "AAA")])));
    const r = await extractWithAi({ fileName: "a.txt", text: "x" });
    expect(create).toHaveBeenCalledTimes(2);
    expect(r.data.transactions).toHaveLength(1);
  });

  it("un texto largo se lee por partes en paralelo y se une", async () => {
    const { extractWithAi } = await import("../src/lib/import/ai");
    const lines = Array.from({ length: 400 }, (_, i) => `Compra ${String((i % 28) + 1).padStart(2, "0")}/01/2026 TICKER${i} monto ${i}.000,00 detalle largo de la operación número ${i}`);
    create.mockImplementation(async (req: { messages: { content: { type: string; text?: string }[] }[] }) => {
      const text = req.messages[0].content.at(-1)!.text!;
      const syms = [...text.matchAll(/TICKER(\d+)/g)].map((m) => m[1]);
      return reply(doc(syms.map((s) => tx("2026-01-05", `T${s}`))));
    });
    const r = await extractWithAi({ fileName: "movs.pdf", text: lines.join("\n") });
    expect(create.mock.calls.length).toBeGreaterThan(3);
    expect(r.kind).toBe("transactions");
    expect(new Set(r.data.transactions.map((t) => t.symbol)).size).toBe(400);
  });

  it("si la respuesta se corta por larga, parte el texto en dos", async () => {
    const { extractWithAi } = await import("../src/lib/import/ai");
    const text = Array.from({ length: 40 }, (_, i) => `Compra 0${(i % 9) + 1}/02/2026 SYM${i} -100,00 una fila con bastante texto para pasar el mínimo`).join("\n");
    create.mockResolvedValueOnce(reply("{", "max_tokens"))
      .mockResolvedValueOnce(reply(doc([tx("2026-02-01", "A")])))
      .mockResolvedValueOnce(reply(doc([tx("2026-02-02", "B")])));
    const r = await extractWithAi({ fileName: "a.txt", text });
    expect(create).toHaveBeenCalledTimes(3);
    expect(r.data.transactions.map((t) => t.symbol).sort()).toEqual(["A", "B"]);
  });

  it("si el modelo no acepta la salida estructurada, pide JSON plano", async () => {
    const { extractWithAi } = await import("../src/lib/import/ai");
    create.mockRejectedValueOnce(Object.assign(new Error("output_config: unsupported"), { status: 400 })).mockResolvedValueOnce(reply(doc([], [{ symbol: "AAPL", assetType: "stock", quantity: 5 }])));
    const r = await extractWithAi({ fileName: "a.png", image: { base64: "AAAA", mediaType: "image/png" } });
    expect(r.kind).toBe("holdings");
    expect(create.mock.calls[1][0].output_config).toBeUndefined();
  });

  it("los errores llegan con un mensaje claro", async () => {
    const { extractWithAi, ReadError } = await import("../src/lib/import/ai");
    const fail = async (err: object) => { create.mockReset(); create.mockRejectedValue(err); return extractWithAi({ fileName: "a.pdf", pdfBase64: "AAAA" }).catch((e) => e); };
    const saturated = await fail(Object.assign(new Error("Overloaded"), { status: 529 }));
    expect(saturated).toBeInstanceOf(ReadError);
    expect(saturated.message).toContain("saturado");
    expect((await fail(Object.assign(new Error("Your credit balance is too low"), { status: 400 }))).message).toContain("crédito");
    expect((await fail(Object.assign(new Error("PDF is password protected"), { status: 400 }))).message).toContain("contraseña");
    expect((await fail(Object.assign(new Error("A maximum of 100 PDF pages may be provided"), { status: 400 }))).message).toContain("demasiado grande");
  });

  it("parseDocument nunca tira error: devuelve el motivo", async () => {
    const { parseDocument } = await import("../src/lib/import/pipeline");
    create.mockRejectedValue(Object.assign(new Error("Overloaded"), { status: 529 }));
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(0)]).buffer as ArrayBuffer;
    const d = await parseDocument({ name: "captura.png", buffer: png });
    expect(d.kind).toBe("unknown");
    expect(d.failed).toContain("saturado");
  });

  it("una planilla que el lector fijo no entiende pasa a la IA", async () => {
    const { parseDocument } = await import("../src/lib/import/pipeline");
    create.mockResolvedValue(reply({ ...doc([], [{ symbol: "GGAL", assetType: "stock", quantity: 100, price: 7000 }]), asOf: "2026-11-20" }));
    const csv = new TextEncoder().encode("Informe de cuenta\nGGAL cien acciones a 7000\nfin\n").buffer as ArrayBuffer;
    const d = await parseDocument({ name: "raro.csv", buffer: csv });
    expect(d.method).toBe("ai");
    expect(d.data.holdings[0].symbol).toBe("GGAL");
  });
});

describe("lectura por etapas de documentos largos", () => {
  const longText = () => Array.from({ length: 400 }, (_, i) => `Compra ${String((i % 28) + 1).padStart(2, "0")}/01/2026 TICKER${i} monto ${i}.000,00 detalle largo de la operación número ${i}`).join("\n");
  const answer = async (req: { messages: { content: { type: string; text?: string }[] }[] }) => {
    const text = req.messages[0].content.at(-1)!.text!;
    const syms = [...text.matchAll(/TICKER(\d+)/g)].map((m) => m[1]);
    return reply(doc(syms.map((s) => tx("2026-01-05", `T${s}`))));
  };
  const memory = () => {
    const saved = new Map<number, unknown>();
    return {
      saved,
      store: { get: async () => new Map(saved) as Map<number, never>, set: async (i: number, _t: number, r: unknown) => { saved.set(i, r); } },
    };
  };

  it("sin tiempo para todas las partes, guarda las leídas y avisa cuántas van; el próximo pedido sigue desde ahí", async () => {
    const { extractWithAi, PendingRead } = await import("../src/lib/import/ai");
    const m = memory();
    create.mockImplementation(async (req: Parameters<typeof answer>[0]) => { await new Promise((r) => setTimeout(r, 120)); return answer(req); });
    // Plazo que vence enseguida: solo arranca la primera tanda (5 en paralelo).
    const err = await extractWithAi({ fileName: "movs.pdf", text: longText() }, { store: m.store, deadline: Date.now() + 40 }).catch((e) => e);
    expect(err).toBeInstanceOf(PendingRead);
    expect(err.done).toBe(5);
    expect(err.total).toBeGreaterThan(5);
    expect(m.saved.size).toBe(5);
    const calls = create.mock.calls.length;
    // Segundo pedido con tiempo: termina sin volver a leer lo guardado.
    create.mockImplementation(answer);
    const r = await extractWithAi({ fileName: "movs.pdf", text: longText() }, { store: m.store, deadline: Date.now() + 60_000 });
    expect(create.mock.calls.length - calls).toBe(err.total - 5);
    expect(new Set(r.data.transactions.map((t) => t.symbol)).size).toBe(400);
  });
});
