/**
 * Prueba de punta a punta de la carga contra un Postgres real (con seguridad por
 * fila y la función de guardado atómico): leer → combinar → confirmar.
 * Corre solo si hay una base de prueba: PG_TEST_URL=postgres://… (con el esquema cargado).
 */
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./helpers/fakeSupabase";

vi.mock("server-only", () => ({}));
vi.mock("../src/lib/supabase/server", () => ({ createClient: async () => { throw new Error("no usar en pruebas"); }, createServiceClient: () => null, requireUser: async () => ({}) }));

const url = process.env.PG_TEST_URL;
const dir = "tests/fixtures/private";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P_INVIU = "00000000-0000-4000-8000-000000000001", P_RACO = "00000000-0000-4000-8000-000000000002";
const file = (path: string) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const hashOf = (buf: ArrayBuffer) => createHash("sha256").update(Buffer.from(buf)).digest("hex");

describe.skipIf(!url || !existsSync(`${dir}/inviu`))("carga completa contra la base (leer → combinar → confirmar)", () => {
  let pool: pg.Pool;
  const as = (uid: string | null) => fakeSupabase(pool, uid) as unknown as SupabaseClient & { files: Map<string, ArrayBuffer> };
  const count = async (sql: string, ...v: unknown[]) => Number((await pool.query(sql, v)).rows[0].n);

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query("delete from public.portfolios where owner in ($1, $2)", [A, B]);
    await pool.query("insert into auth.users (id) values ($1), ($2) on conflict do nothing", [A, B]);
    await pool.query("insert into public.portfolios (id, owner, name, base_currency) values ($1, $3, 'Inviu', 'USD'), ($2, $3, 'Raco', 'USD')", [P_INVIU, P_RACO, A]);
  });
  afterAll(async () => { await pool?.end(); });

  it("Inviu: lee una vez, usa la caché, convierte a USD y guarda todo junto", async () => {
    const { readFile, combine, confirm } = await import("../src/lib/importService");
    const db = as(A);
    const name = "Tenencias-244568-2026-11-27.xlsx";
    const buffer = file(`${dir}/inviu/${name}`);
    const hash = hashOf(buffer);

    // 1) Sin contenido: pide que se suba, en la carpeta del usuario.
    const need = await readFile(db, A, P_INVIU, { name, hash });
    expect(need).toMatchObject({ need: true });
    const uploadPath = (need as { uploadPath: string }).uploadPath;
    expect(uploadPath.startsWith(`${A}/${P_INVIU}/`)).toBe(true);

    // 2) Subido al almacenamiento: lo lee desde ahí.
    await db.storage.from("documents").upload(uploadPath, buffer);
    const first = await readFile(db, A, P_INVIU, { name, hash, path: uploadPath });
    expect(first).toMatchObject({ kind: "holdings", method: "tabular", holdings: 13, asOf: "2026-11-27", cached: false, failed: null });
    const id = (first as { id: string }).id;

    // 3) El mismo archivo otra vez: sale de la caché, sin subirlo ni leerlo.
    const again = await readFile(db, A, P_INVIU, { name: "copia.xlsx", hash });
    expect(again).toMatchObject({ id, cached: true, holdings: 13 });
    expect(await count("select count(*) n from documents where portfolio_id = $1", P_INVIU)).toBe(1);

    // 4) Una ruta fuera de la carpeta propia se rechaza.
    await expect(readFile(db, A, P_INVIU, { name, path: `${B}/${P_INVIU}/x.xlsx` })).rejects.toThrow("inválida");

    // 5) Combinar: todo en USD al MEP del archivo.
    const analysis = await combine(db, P_INVIU, [id]);
    expect(analysis.batch.currency).toBe("USD");
    expect(analysis.batch.holdings).toHaveLength(15);
    expect(analysis.total).toBeGreaterThan(12000);
    expect(analysis.total).toBeLessThan(15000);
    expect(analysis.batch.cash).toBeCloseTo(2319464.72 / 1657.826 + 37.27, 1);
    expect(analysis.previous).toBeNull();
    expect(analysis.documents[0].warnings[0]).toContain("MEP");

    // 6) Confirmar: corte + tenencias + documento confirmado, en una sola operación.
    const input = { documentIds: [id], kinds: ["holdings"], batch: analysis.batch, history: [], decisions: { acceptSplits: [], recordCashGap: false } };
    const saved = await confirm(db, P_INVIU, input, "SPY");
    expect(saved.snapshot).toBe(true);
    expect(await count("select count(*) n from holdings where portfolio_id = $1", P_INVIU)).toBe(15);
    expect(await count("select count(*) n from documents where portfolio_id = $1 and status = 'confirmed'", P_INVIU)).toBe(1);
    const snap = (await pool.query("select total_value, cash, as_of::text from snapshots where portfolio_id = $1", [P_INVIU])).rows;
    expect(snap).toHaveLength(1);
    expect(Number(snap[0].total_value)).toBeCloseTo(analysis.total!, 2);

    // 7) Confirmar de nuevo no duplica nada.
    await confirm(db, P_INVIU, input, "SPY");
    expect(await count("select count(*) n from snapshots where portfolio_id = $1", P_INVIU)).toBe(1);
    expect(await count("select count(*) n from holdings where portfolio_id = $1", P_INVIU)).toBe(15);

    // 8) Al subirlo otro día, avisa que ya estaba cargado y muestra el último corte para comparar.
    const later = await readFile(db, A, P_INVIU, { name, hash });
    expect((later as { warnings: string[] }).warnings[0]).toContain("Ya habías cargado");
    const second = await combine(db, P_INVIU, [id]);
    expect(second.previous?.total).toBeCloseTo(analysis.total!, 2);
  });

  it("si el guardado falla a mitad, la cartera queda exactamente como estaba", async () => {
    const { confirm } = await import("../src/lib/importService");
    const db = as(A);
    const before = (await pool.query("select id from snapshots where portfolio_id = $1", [P_INVIU])).rows[0].id;
    const bad = {
      documentIds: [], kinds: ["holdings"], history: [], decisions: { acceptSplits: [], recordCashGap: false },
      batch: { currency: "USD", asOf: "2026-11-27", cash: null, platform: null, accountName: null, fx: null,
        transactions: [{ date: "2026-11-26", type: "deposit" as const, amount: 123 }],
        holdings: [{ symbol: "OK", assetType: "stock" as const, quantity: 1, price: 1, marketValue: 1 }, { symbol: null as unknown as string, assetType: "stock" as const, quantity: 1 }] },
    };
    await expect(confirm(db, P_INVIU, bad, "SPY")).rejects.toThrow("No se cambió nada");
    expect((await pool.query("select id from snapshots where portfolio_id = $1", [P_INVIU])).rows[0].id).toBe(before);
    expect(await count("select count(*) n from holdings where portfolio_id = $1", P_INVIU)).toBe(15);
    expect(await count("select count(*) n from transactions where portfolio_id = $1", P_INVIU)).toBe(0);
  });

  it("si la base todavía no tiene la función de guardado, guarda igual paso a paso", async () => {
    const { confirm } = await import("../src/lib/importService");
    const real = as(A);
    const db = { ...real, from: real.from, storage: real.storage, rpc: async () => ({ data: null, error: { message: "Could not find the function public.save_import in the schema cache", code: "PGRST202" } }) } as unknown as SupabaseClient;
    const out = await confirm(db, P_INVIU, {
      documentIds: [], kinds: ["holdings"], history: [{ asOf: "2026-10-30", total: 13000, cash: 0 }], decisions: { acceptSplits: [], recordCashGap: false },
      batch: { currency: "USD", asOf: "2026-11-26", cash: null, platform: null, accountName: null, fx: null,
        transactions: [{ date: "2026-11-25", type: "dividend", symbol: "MSFT", amount: 2 }],
        holdings: [{ symbol: "MSFT", assetType: "stock", quantity: 101, price: 17.4, marketValue: 1757.4 }] },
    }, "SPY");
    expect(out).toMatchObject({ saved: 1, snapshot: true, history: 1 });
    expect(await count("select count(*) n from holdings h join snapshots s on s.id = h.snapshot_id where s.portfolio_id = $1 and s.as_of = '2026-11-26'", P_INVIU)).toBe(1);
    // Se deja la cartera como estaba para las pruebas siguientes.
    await pool.query("delete from snapshots where portfolio_id = $1 and as_of in ('2026-11-26', '2026-10-30')", [P_INVIU]);
    await pool.query("delete from transactions where portfolio_id = $1", [P_INVIU]);
  });

  it("otro usuario no puede leer ni guardar en una cartera ajena", async () => {
    const { readFile, combine, confirm } = await import("../src/lib/importService");
    const intruder = as(B);
    const buffer = file(`${dir}/inviu/Tenencias-244568-2026-11-27.xlsx`);
    await expect(readFile(intruder, B, P_INVIU, { name: "x.xlsx", buffer })).rejects.toThrow();
    const ids = (await pool.query("select id from documents where portfolio_id = $1", [P_INVIU])).rows.map((r) => r.id);
    const seen = await combine(intruder, P_INVIU, ids);
    expect(seen.documents).toHaveLength(0);
    expect(seen.batch.holdings).toHaveLength(0);
    await expect(confirm(intruder, P_INVIU, { documentIds: [], kinds: [], history: [], decisions: { acceptSplits: [], recordCashGap: false },
      batch: { currency: "USD", asOf: null, cash: null, holdings: [], transactions: [{ date: "2026-11-26", type: "deposit", amount: 1 }] } }, "SPY")).rejects.toThrow();
    expect(await count("select count(*) n from transactions where portfolio_id = $1", P_INVIU)).toBe(0);
  });

  it.runIf(existsSync(`${dir}/raco-migracion.json`))("Pershing: cuatro archivos juntos (tenencias, costos, movimientos y migración)", async () => {
    const { readFile, combine, confirm } = await import("../src/lib/importService");
    const db = as(A);
    const names: [string, string][] = [["raco-migracion.json", "raco-migracion.json"], ["pershing-holdings.xlsx", "Holdings.xlsx"], ["pershing-ugl.xlsx", "UnrealizedGainLoss_11_03_2026.xlsx"], ["pershing-history.xlsx", "History.xlsx"]];
    const docs = await Promise.all(names.map(([f, name]) => readFile(db, A, P_RACO, { name, buffer: file(`${dir}/${f}`) })));
    expect(docs.every((d) => "id" in d && !d.failed)).toBe(true);
    const ids = docs.map((d) => (d as { id: string }).id);
    const analysis = await combine(db, P_RACO, ids);
    expect(analysis.batch.holdings.length).toBeGreaterThan(5);
    expect(analysis.history).toHaveLength(15);
    expect(analysis.reconciliation.newTransactions.length).toBeGreaterThan(20);
    const kinds = analysis.documents.map((d) => d.kind);
    const out = await confirm(db, P_RACO, { documentIds: ids, kinds, batch: analysis.batch, history: analysis.history, decisions: { acceptSplits: [], recordCashGap: false } }, "SPY");
    expect(out.saved).toBe(analysis.reconciliation.newTransactions.length);
    expect(out.snapshot).toBe(true);
    expect(await count("select count(*) n from snapshots where portfolio_id = $1 and source = 'import'", P_RACO)).toBeGreaterThan(10);
    expect(await count("select count(*) n from documents where portfolio_id = $1 and status = 'confirmed'", P_RACO)).toBe(4);
    // Segunda vez: todo figura como ya cargado y no se agrega nada.
    const again = await combine(db, P_RACO, ids);
    expect(again.reconciliation.newTransactions).toHaveLength(0);
    expect(again.reconciliation.duplicates).toBe(analysis.reconciliation.newTransactions.length);
    const total = await count("select count(*) n from transactions where portfolio_id = $1", P_RACO);
    await confirm(db, P_RACO, { documentIds: ids, kinds, batch: again.batch, history: again.history, decisions: { acceptSplits: [], recordCashGap: false } }, "SPY");
    expect(await count("select count(*) n from transactions where portfolio_id = $1", P_RACO)).toBe(total);
  });
});
