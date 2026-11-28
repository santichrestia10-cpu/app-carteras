/**
 * Detecta cuando en una misma carga se mezclaron archivos de cuentas distintas
 * (por ejemplo, el extracto de un broker y el reporte de costos de otro).
 * Mezclarlos da una cartera que no existe, así que se avisa antes de guardar.
 */
import type { ParsedDocument } from "../model";
import { canonSymbol } from "./dedupe";

export interface AccountGroup {
  /** Posición de cada documento del grupo en la lista recibida. */
  indexes: number[];
  files: string[];
  /** Algunos activos del grupo, para que el usuario lo reconozca. */
  symbols: string[];
  platform: string | null;
  asOf: string | null;
}

type Info = { held: Set<string>; traded: Set<string>; all: Set<string> };

function info(d: ParsedDocument): Info {
  const held = new Set(d.data.holdings.filter((h) => h.assetType !== "cash").map((h) => canonSymbol(h.symbol)));
  const traded = new Set(d.data.transactions.filter((t) => t.symbol && (t.type === "buy" || t.type === "sell")).map((t) => canonSymbol(t.symbol!)));
  return { held, traded, all: new Set([...held, ...traded]) };
}

const shared = (a: Set<string>, b: Set<string>) => [...a].filter((s) => b.has(s)).length;
const days = (a?: string | null, b?: string | null) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86400_000 : 0);

/** ¿Los dos documentos pueden ser de la misma cuenta? */
function sameAccount(a: ParsedDocument, b: ParsedDocument, ia: Info, ib: Info): boolean {
  // Sin activos de un lado (solo efectivo, solo aportes) no hay con qué comparar.
  if (!ia.all.size || !ib.all.size) return true;
  const bothHold = ia.held.size > 0 && ib.held.size > 0;
  if (bothHold) {
    const n = shared(ia.held, ib.held);
    // Varias capturas del mismo día de una lista larga: cada una trae posiciones distintas.
    const pieces = a.kind === "holdings" && b.kind === "holdings" && a.data.asOf === b.data.asOf
      && !(a.data.platform && b.data.platform && a.data.platform !== b.data.platform);
    if (pieces) return true;
    if (ia.held.size + ib.held.size < 3) return true;
    if (n === 0) return shared(ia.all, ib.all) > 0 && days(a.data.asOf, b.data.asOf) > 45;
    // Cortes cercanos de una misma cuenta comparten casi todo.
    return days(a.data.asOf, b.data.asOf) > 45 || n / Math.min(ia.held.size, ib.held.size) >= 0.25;
  }
  // Un archivo de movimientos contra uno con tenencias: alguna operación tiene que coincidir.
  const [tx, other] = ia.held.size ? [ib, ia] : [ia, ib];
  if (tx.traded.size < 2) return true;
  return shared(tx.traded, other.all) > 0;
}

/**
 * Agrupa los documentos por cuenta. Un solo grupo: todo normal. Dos o más: los
 * archivos no comparten activos y casi seguro son de cuentas distintas.
 */
export function splitByAccount(docs: ParsedDocument[]): AccountGroup[] {
  const infos = docs.map(info);
  const parent = docs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const relevant = docs.map((_, i) => i).filter((i) => infos[i].all.size > 0);
  for (const i of relevant) for (const j of relevant) if (i < j && sameAccount(docs[i], docs[j], infos[i], infos[j])) parent[find(i)] = find(j);

  const groups = new Map<number, number[]>();
  for (const i of relevant) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  if (groups.size < 2) return [];
  return [...groups.values()].map((indexes) => {
    const held = indexes.flatMap((i) => docs[i].data.holdings.filter((h) => h.assetType !== "cash"))
      .sort((x, y) => (y.marketValue ?? 0) - (x.marketValue ?? 0)).map((h) => canonSymbol(h.symbol));
    const symbols = [...new Set([...held, ...indexes.flatMap((i) => [...infos[i].traded])])];
    return {
      indexes,
      files: indexes.map((i) => docs[i].fileName),
      symbols: symbols.slice(0, 6),
      platform: indexes.map((i) => docs[i].data.platform).find(Boolean) ?? null,
      asOf: indexes.map((i) => docs[i].data.asOf).filter(Boolean).sort().at(-1) ?? null,
    };
  });
}

/**
 * ¿Lo que se va a cargar se parece a lo que la cartera ya tiene? Devuelve false
 * cuando no comparte ningún activo con las posiciones ni con los movimientos guardados.
 */
export function matchesPortfolio(incoming: string[], stored: string[]): boolean {
  const a = new Set(incoming.map(canonSymbol));
  const b = new Set(stored.map(canonSymbol));
  if (a.size < 2 || b.size < 2) return true;
  return shared(a, b) > 0;
}
