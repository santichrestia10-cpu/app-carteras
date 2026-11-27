/**
 * Cliente de Supabase de prueba, respaldado por un Postgres local real: cada
 * consulta corre como el rol "authenticated" con el usuario indicado, así se
 * prueban la lógica de la app, la seguridad por fila y las funciones de la base.
 * Implementa solo la parte del armador de consultas que usa la app.
 */
import pg from "pg";

pg.types.setTypeParser(1700, (v) => parseFloat(v)); // numeric → número (como la API real)
pg.types.setTypeParser(20, (v) => parseInt(v, 10));
pg.types.setTypeParser(1082, (v) => v); // date → "yyyy-mm-dd"
pg.types.setTypeParser(1184, (v) => new Date(v).toISOString());

const JSON_COLS = new Set(["warnings", "parsed"]);
type Filter = { sql: string; values: unknown[] };
type Result = { data: unknown; error: { message: string; code?: string } | null };

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private cols = "*";
  private filters: Filter[] = [];
  private orderBy: string[] = [];
  private lim: number | null = null;
  private rows: Record<string, unknown>[] = [];
  private patch: Record<string, unknown> = {};
  private returning: string | null = null;
  private mode: "many" | "single" | "maybe" = "many";
  private conflict: string | null = null;

  constructor(private pool: pg.Pool, private uid: string | null, private table: string) {}
  select(cols = "*") { if (this.op === "select") this.cols = cols; else this.returning = cols; return this; }
  insert(rows: Record<string, unknown> | Record<string, unknown>[]) { this.op = "insert"; this.rows = Array.isArray(rows) ? rows : [rows]; return this; }
  upsert(rows: Record<string, unknown> | Record<string, unknown>[], o: { onConflict?: string } = {}) { this.insert(rows); this.conflict = o.onConflict ?? ""; return this; }
  update(patch: Record<string, unknown>) { this.op = "update"; this.patch = patch; return this; }
  delete() { this.op = "delete"; return this; }
  private f(sql: string, ...values: unknown[]) { this.filters.push({ sql, values }); return this; }
  eq(c: string, v: unknown) { return this.f(`"${c}" = ?`, v); }
  neq(c: string, v: unknown) { return this.f(`"${c}" <> ?`, v); }
  gte(c: string, v: unknown) { return this.f(`"${c}" >= ?`, v); }
  lte(c: string, v: unknown) { return this.f(`"${c}" <= ?`, v); }
  in(c: string, v: unknown[]) { return this.f(`"${c}"::text = any(?::text[])`, v.map(String)); }
  is(c: string, v: null) { void v; return this.f(`"${c}" is null`); }
  not(c: string, op: string, v: unknown) { if (op !== "is" || v !== null) throw new Error("no soportado"); return this.f(`"${c}" is not null`); }
  order(c: string, o: { ascending?: boolean } = {}) { this.orderBy.push(`"${c}" ${o.ascending === false ? "desc" : "asc"}`); return this; }
  limit(n: number) { this.lim = n; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }

  private build(): { text: string; values: unknown[] } {
    const values: unknown[] = [];
    const p = (v: unknown, col?: string) => { values.push(col && JSON_COLS.has(col) && v != null ? JSON.stringify(v) : v); return `$${values.length}`; };
    const where = () => (this.filters.length ? " where " + this.filters.map((f) => { let i = 0; return f.sql.replace(/\?/g, () => p(f.values[i++])); }).join(" and ") : "");
    const tail = () => (this.orderBy.length ? ` order by ${this.orderBy.join(", ")}` : "") + (this.lim != null ? ` limit ${this.lim}` : "");
    if (this.op === "select") return { text: `select ${this.cols} from public."${this.table}"${where()}${tail()}`, values };
    if (this.op === "delete") return { text: `delete from public."${this.table}"${where()}`, values };
    if (this.op === "update") {
      const set = Object.entries(this.patch).map(([k, v]) => `"${k}" = ${p(v, k)}`).join(", ");
      return { text: `update public."${this.table}" set ${set}${where()}${this.returning ? ` returning ${this.returning}` : ""}`, values };
    }
    const keys = [...new Set(this.rows.flatMap((r) => Object.keys(r)))];
    const tuples = this.rows.map((r) => `(${keys.map((k) => p(r[k] ?? null, k)).join(", ")})`).join(", ");
    const conflict = this.conflict != null ? ` on conflict${this.conflict ? ` (${this.conflict})` : ""} do nothing` : "";
    return { text: `insert into public."${this.table}" (${keys.map((k) => `"${k}"`).join(", ")}) values ${tuples}${conflict}${this.returning ? ` returning ${this.returning}` : ""}`, values };
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, ko?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return run(this.pool, this.uid, async (c) => {
      const q = this.build();
      const res = await c.query(q.text, q.values);
      const rows = res.rows ?? [];
      if (this.op !== "select" && !this.returning) return null;
      if (this.mode === "many") return rows;
      if (this.mode === "single" && rows.length !== 1) throw Object.assign(new Error("JSON object requested, multiple (or no) rows returned"), { code: "PGRST116" });
      return rows[0] ?? null;
    }).then(ok, ko);
  }
}

async function run(pool: pg.Pool, uid: string | null, fn: (c: pg.PoolClient) => Promise<unknown>): Promise<Result> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${uid ? "authenticated" : "anon"}`);
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
    const data = await fn(c);
    await c.query("commit");
    return { data, error: null };
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    const err = e as { message: string; code?: string };
    return { data: null, error: { message: err.message, code: err.code } };
  } finally {
    c.release();
  }
}

export function fakeSupabase(pool: pg.Pool, uid: string | null) {
  const files = new Map<string, ArrayBuffer>();
  return {
    files,
    from: (table: string) => new Query(pool, uid, table),
    rpc: (name: string, args: Record<string, unknown>) => run(pool, uid, async (c) => {
      const keys = Object.keys(args);
      const values = keys.map((k) => (Array.isArray(args[k]) && k.endsWith("_ids") ? args[k] : args[k] != null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
      const res = await c.query(`select public."${name}"(${keys.map((k, i) => `"${k}" => $${i + 1}`).join(", ")}) as out`, values);
      return res.rows[0].out;
    }),
    storage: {
      from: () => ({
        upload: async (path: string, body: ArrayBuffer) => { if (uid && !path.startsWith(uid + "/")) return { data: null, error: { message: "denied" } }; files.set(path, body); return { data: { path }, error: null }; },
        download: async (path: string) => (files.has(path) ? { data: { arrayBuffer: async () => files.get(path)! }, error: null } : { data: null, error: { message: "not found" } }),
      }),
    },
  };
}
