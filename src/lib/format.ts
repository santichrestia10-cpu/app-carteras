const n0 = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const n2 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n1 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nq = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 4 });

const symbolOf = (cur = "USD") => (cur === "USD" ? "US$" : cur === "ARS" ? "$" : cur);

export function money(v: number | null | undefined, cur = "USD", decimals = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const f = decimals ? n2 : n0;
  return `${v < 0 ? "−" : ""}${symbolOf(cur)} ${f.format(Math.abs(v))}`;
}

export function moneySigned(v: number | null | undefined, cur = "USD"): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${symbolOf(cur)} ${n0.format(Math.abs(v))}`;
}

export function price(v: number | null | undefined, cur = "USD"): string {
  return money(v, cur, 2);
}

export function pct(v: number | null | undefined, signed = true): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = signed ? (v > 0 ? "+" : v < 0 ? "−" : "") : v < 0 ? "−" : "";
  return `${s}${n1.format(Math.abs(v * 100))}%`;
}

export function qty(v: number | null | undefined): string {
  return v == null ? "—" : nq.format(v);
}

export function date(iso: string | null | undefined, withYear = true): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return withYear ? `${d}/${m}/${y}` : `${d}/${m}`;
}

export function tone(v: number | null | undefined): string {
  return v == null || v === 0 ? "" : v > 0 ? "pos" : "neg";
}
