import { NextResponse, type NextRequest } from "next/server";
import { loadPortfolio } from "@/lib/data";
import { isLocalListing } from "@/lib/fx";
import { positionHistory } from "@/lib/history";
import { getSeries } from "@/lib/prices";

export const maxDuration = 30;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Evolución de una posición: valor, precio y cantidad en el tiempo, más sus operaciones. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const symbol = request.nextUrl.searchParams.get("s") ?? "";
  const v = await loadPortfolio(id, { benchmark: false });
  if (!v) return NextResponse.json({ error: "Cartera no encontrada." }, { status: 404 });
  const pos = v.valuation.positions.find((p) => p.symbol === symbol);
  if (!pos) return NextResponse.json({ error: "Posición no encontrada." }, { status: 404 });

  const txs = v.transactions.filter((t) => t.symbol === symbol);
  const trades = txs.filter((t) => t.type === "buy" || t.type === "sell" || t.type === "split")
    .map((t) => ({ date: t.date, type: t.type, quantity: t.quantity, price: t.price, amount: t.amount }));
  const today = day(Date.now());
  const firstBuy = txs.filter((t) => t.type === "buy" || t.type === "transfer_in").map((t) => t.date).sort()[0];
  const from = firstBuy ? day(Date.parse(firstBuy) - 14 * 86400_000) : day(Date.now() - 180 * 86400_000);

  // Lo que cotiza en pesos o sin ticker estándar no tiene historial en el proveedor.
  const local = isLocalListing(pos.currency, v.portfolio.base_currency) || !/^[A-Z0-9.\-]{1,12}$/.test(symbol);
  if (local) return NextResponse.json({ points: [], trades, note: "No hay historial de precios para este instrumento: se muestran solo sus operaciones." });

  const { series, missing } = await getSeries([symbol], from, today, 1);
  const s = series[symbol] ?? [];
  if (!s.length) {
    return NextResponse.json({ points: [], trades, note: missing.length ? "Cargando el historial de precios: probá de nuevo en un minuto." : "El proveedor no tiene historial para este ticker." });
  }
  // Días con cotización (como mucho ~250 puntos), más los días con operaciones y hoy.
  const inRange = s.filter((x) => x.date >= from).map((x) => x.date);
  const step = Math.max(1, Math.ceil(inRange.length / 250));
  const dates = [...inRange.filter((_, i) => i % step === 0), ...trades.map((t) => t.date), today];
  const points = positionHistory(pos.quantity, txs, dates, s, pos.price);
  // El punto de hoy, con el precio en vivo.
  const last = points.at(-1);
  if (last && last.date === today && pos.price != null) { last.price = pos.price; last.value = pos.price * pos.quantity; }
  return NextResponse.json({ points, trades, cost: pos.costBasis, note: null });
}
