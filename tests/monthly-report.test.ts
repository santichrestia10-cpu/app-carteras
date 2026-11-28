/** Reporte mensual: qué mes cubre, qué dice el mail y que cada usuario reciba uno solo por mes. */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
import { periodLabel, periodOf, reportEmail, reportPdf, reportPush, runMonthly, type Built } from "../src/lib/monthlyReport";
import type { SummaryFacts } from "../src/lib/summary";

const facts = (total = 767347): SummaryFacts => ({
  scope: "Patrimonio total", all: true, currency: "USD", generatedAt: "2026-12-01", total, dayChange: null, dayChangePct: null,
  contributions: 950000, net: total - 950000, netPct: total / 950000 - 1, unrealized: null, unrealizedPct: null, cash: 96449, cashPct: 0.126, income: 0, taxes: 0,
  benchmark: null, composition: [{ key: "stock", label: "Acciones", value: total, weight: 1 }], top: [], positions: 9, portfolios: [], excluded: [],
});
const built = (total?: number): Built => ({ facts: facts(total), text: { headline: "Mes <estable>.", highlights: [{ title: "Concentración", text: "NVDA pesa 15%." }], watch: [] } });

/** Base simulada: solo las tablas y consultas que usa el envío mensual. */
function fakeDb(prefs: string[], reports: Record<string, unknown>[] = []) {
  let n = 0;
  const table = (name: string) => {
    const filters: ((r: Record<string, unknown>) => boolean)[] = [];
    let patch: Record<string, unknown> | null = null, inserted: Record<string, unknown> | null = null, desc = false;
    const rows = (): Record<string, unknown>[] => (name === "report_prefs" ? prefs.map((owner): Record<string, unknown> => ({ owner, monthly: true })) : reports).filter((r) => filters.every((f) => f(r)));
    const run = () => {
      if (inserted) {
        if (reports.some((r) => r.owner === inserted!.owner && r.period === inserted!.period)) return { data: null, error: { message: "duplicado" } };
        const row = { id: `r${++n}`, ...inserted }; reports.push(row); return { data: row, error: null };
      }
      if (patch) { rows().forEach((r) => Object.assign(r, patch)); return { data: null, error: null }; }
      const list = [...rows()].sort((a, b) => String(a.period).localeCompare(String(b.period)) * (desc ? -1 : 1));
      return { data: list, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q, insert: (v: Record<string, unknown>) => { inserted = v; return q; }, update: (v: Record<string, unknown>) => { patch = v; return q; },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; }, lt: (k: string, v: string) => { filters.push((r) => String(r[k]) < v); return q; },
      order: (_: string, o: { ascending: boolean }) => { desc = !o.ascending; return q; }, limit: () => q,
      single: async () => run(), maybeSingle: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: r.error }; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    };
    return q;
  };
  const db = { from: table, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@ejemplo.com` } } }) } } };
  return { db: db as unknown as SupabaseClient, reports };
}

describe("reporte mensual", () => {
  it("el reporte del día 1 es el del mes que cerró", () => {
    expect(periodOf("2026-12-01")).toBe("2026-11");
    expect(periodOf("2027-01-01")).toBe("2026-12");
    expect(periodLabel("2026-11")).toBe("noviembre de 2026");
  });

  it("el mail muestra el total, la comparación con el reporte anterior y cómo darse de baja", () => {
    const m = reportEmail({ ...built(), period: "2026-11", previousTotal: 700000 });
    expect(m.subject).toContain("noviembre de 2026");
    expect(m.html).toContain("767.347");
    expect(m.html).toContain("Contra el reporte anterior");
    expect(m.html).toContain("Mes &lt;estable&gt;."); // el texto de la IA va escapado
    expect(m.html).toContain("/cuenta");
    expect(m.text).toContain("Para dejar de recibirlo");
  });

  it("sin reporte anterior no inventa una comparación", () => {
    expect(reportEmail({ ...built(), period: "2026-11" }).html).not.toContain("Contra el reporte anterior");
  });

  it("arma el PDF en el servidor", async () => {
    expect((await reportPdf(built())).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("el aviso no muestra montos y lleva directo al reporte", () => {
    const p = reportPush("2026-11", "abc");
    expect(p.title).toBe("Tu reporte de noviembre de 2026 está listo");
    expect(p.url).toBe("/reportes/abc");
    expect(`${p.title} ${p.body}`).not.toMatch(/\$|US|\d{1,3}\.\d{3}/);
  });

  it("arma uno por usuario que lo activó, avisa por notificación y no repite si se vuelve a correr", async () => {
    const { db, reports } = fakeDb(["ana", "beto"]);
    const notify = vi.fn(async () => 1);
    const send = vi.fn(async () => {});
    const deps = { db, today: "2026-12-01", build: async () => built(), notify, send, canSend: () => false };
    expect(await runMonthly(deps)).toMatchObject({ period: "2026-11", saved: 2, notified: 2, sent: 0, failed: 0, pending: 0 });
    expect(notify).toHaveBeenCalledWith(db, "ana", expect.objectContaining({ url: `/reportes/${reports[0].id}` }));
    expect(reports.every((r) => r.notified_at && !r.seen_at)).toBe(true);
    expect(send).not.toHaveBeenCalled(); // por ahora no se manda por mail
    expect(reports.every((r) => !r.email_error)).toBe(true);
    expect(await runMonthly(deps)).toMatchObject({ saved: 0, notified: 0 });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("sin notificaciones activadas el reporte se guarda igual (lo va a ver en el Inicio)", async () => {
    const { db, reports } = fakeDb(["ana"]);
    expect(await runMonthly({ db, today: "2026-12-01", build: async () => built(), notify: async () => 0, canSend: () => false })).toMatchObject({ saved: 1, notified: 0 });
    expect(reports[0].notified_at).toBeUndefined();
  });

  it("si algún día se configura el mail, también lo manda, con el total del reporte anterior", async () => {
    const { db, reports } = fakeDb(["ana"], [{ id: "viejo", owner: "ana", period: "2026-10", facts: facts(700000) }]);
    const send = vi.fn(async () => {});
    expect(await runMonthly({ db, today: "2026-12-01", build: async () => built(), notify: async () => 1, send, canSend: () => true })).toMatchObject({ saved: 1, sent: 1 });
    expect(send).toHaveBeenCalledWith("ana@ejemplo.com", expect.anything(), "2026-11", 700000);
    expect(reports.at(-1)!.emailed_at).toBeTruthy();
  });

  it("si el mail falla queda registrado y no se reintenta solo (para no mandar dos veces)", async () => {
    const { db, reports } = fakeDb(["ana"]);
    const send = vi.fn(async () => { throw new Error("SMTP caído"); });
    const deps = { db, today: "2026-12-01", build: async () => built(), notify: async () => 1, send, canSend: () => true };
    expect(await runMonthly(deps)).toMatchObject({ saved: 1, sent: 0, failed: 1 });
    expect(reports[0].email_error).toBe("SMTP caído");
    await runMonthly(deps);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("quien no tiene datos no recibe nada, y lo que no entra en el tiempo queda para la pasada siguiente", async () => {
    const { db } = fakeDb(["ana", "beto", "caro"]);
    let t = 0;
    const out = await runMonthly({ db, today: "2026-12-01", budgetMs: 50, now: () => t, notify: async () => 1, canSend: () => false,
      build: async (_db, owner) => { t += 40; return owner === "ana" ? null : built(); } });
    expect(out).toMatchObject({ empty: 1, saved: 1, notified: 1, pending: 1 });
  });
});
