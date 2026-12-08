/**
 * Control de consistencia de una lectura con IA, sin depender de cortes anteriores: lo que el
 * propio documento dice tiene que cerrar consigo mismo. Si no cierra, el aviso empieza con
 * "Revisá:" y la pantalla de carga lo cuenta como algo que mirar antes de confirmar.
 *
 * Qué se controla cuando el documento trae un historial (muchos movimientos):
 *  - tenencias vs. movimientos: la cantidad que queda de cada activo según compras y ventas
 *    tiene que coincidir con la tenencia informada (una lectura que cuenta dos veces cada boleto
 *    da el doble en todos; una que lee pocas páginas deja activos abiertos sin tenencia);
 *  - efectivo: el saldo que dejan los movimientos no puede ser muy negativo (faltan aportes o
 *    se leyeron importes de más).
 */
import type { ParsedDocument, Transaction } from "../model";
import { canonSymbol } from "./dedupe";

const SIGN: Partial<Record<Transaction["type"], 1 | -1>> = { buy: 1, transfer_in: 1, split: 1, sell: -1, transfer_out: -1 };
/** A partir de cuántos movimientos se considera que el documento trae el historial completo. */
const HISTORY = 40;
const few = (list: string[]) => (list.length <= 4 ? list.join(", ") : `${list.slice(0, 4).join(", ")} y ${list.length - 4} más`);

export function selfCheck(doc: ParsedDocument): string[] {
  const { holdings, transactions } = doc.data;
  const out: string[] = [];
  if (transactions.length < HISTORY) return out;
  const hasDeposits = transactions.some((t) => t.type === "deposit");

  // Cantidades: lo que queda según los movimientos vs. lo que informan las tenencias.
  const net = new Map<string, number>();
  for (const t of transactions) {
    const s = SIGN[t.type];
    if (!s || !t.symbol || !t.quantity) continue;
    const k = canonSymbol(t.symbol);
    net.set(k, (net.get(k) ?? 0) + s * t.quantity);
  }
  const positions = holdings.filter((h) => h.assetType !== "cash" && h.quantity > 0);
  if (positions.length && hasDeposits) {
    const off: string[] = [];
    for (const h of positions) {
      const n = net.get(canonSymbol(h.symbol));
      if (n == null) continue; // sin compras leídas: puede ser una tenencia anterior al historial
      if (Math.abs(n - h.quantity) > Math.max(0.01, 0.02 * h.quantity)) off.push(`${h.symbol} (tenencia ${fmt(h.quantity)}, movimientos ${fmt(n)})`);
    }
    if (off.length) out.push(`Revisá: la cantidad de ${off.length === 1 ? "un activo" : `${off.length} activos`} no coincide entre las tenencias y los movimientos leídos: ${few(off)}. Puede que alguna operación se haya contado dos veces.`);
    const held = new Set(positions.map((h) => canonSymbol(h.symbol)));
    const missing = [...net].filter(([k, v]) => v > 0.01 && !held.has(k)).map(([k]) => k);
    if (missing.length >= 3 && missing.length > positions.length / 2) out.push(`Revisá: ${missing.length} activos quedan con unidades según los movimientos pero no figuran en las tenencias (${few(missing)}). Puede que falten páginas o posiciones en la lectura.`);
  }

  // Efectivo: no puede quedar muy en rojo.
  if (hasDeposits) {
    const cash = new Map<string, { total: number; inflow: number }>();
    for (const t of transactions) {
      if (!t.amount) continue;
      const c = t.currency ?? doc.data.currency ?? "USD";
      const cur = cash.get(c) ?? { total: 0, inflow: 0 };
      cash.set(c, { total: cur.total + t.amount, inflow: cur.inflow + Math.max(0, t.amount) });
    }
    for (const [c, { total, inflow }] of cash) {
      if (total < -Math.max(1, 0.05 * inflow)) out.push(`Revisá: según los movimientos leídos, el efectivo en ${c === "ARS" ? "pesos" : c === "USD" ? "dólares" : c} termina en ${fmt(total)}, que no puede ser. Faltan aportes o hay importes leídos de más.`);
    }
  }
  return out;
}

const fmt = (n: number) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(n);
