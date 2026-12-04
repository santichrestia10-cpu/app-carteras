import { NextResponse, type NextRequest } from "next/server";
import { toTx } from "@/lib/data";
import { positionHistory } from "@/lib/history";
import { getCryptoSeries, getSeries, isCryptoPosition } from "@/lib/prices";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 30;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Evolución de una posición: valor, precio y cantidad en el tiempo, más sus operaciones.
 * Liviana a propósito: la pantalla ya conoce cantidad, precio y costo, así que acá solo
 * se leen los movimientos de ese ticker (la seguridad por fila filtra lo ajeno) y su historial.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const sp = request.nextUrl.searchParams;
  const symbol = sp.get("s") ?? "";
  const quantity = Number(sp.get("q"));
  const livePrice = sp.get("p") ? Number(sp.get("p")) : null;
  const cost = sp.get("c") ? Number(sp.get("c")) : null;
  const local = sp.get("local") === "1";
  if (!symbol || !Number.isFinite(quantity)) return NextResponse.json({ error: "Faltan datos." }, { status: 400 });

  const supabase = await createClient();
  const [{ data: rows, error }, { data: pf }] = await Promise.all([
    supabase.from("transactions")
      .select("id, date, type, symbol, quantity, price, fees, amount, currency, description")
      .eq("portfolio_id", id).eq("symbol", symbol).order("date"),
    supabase.from("portfolios").select("platform").eq("id", id).maybeSingle(),
  ]);
  if (error) return NextResponse.json({ error: "No se pudieron leer las operaciones." }, { status: 500 });
  const txs = (rows ?? []).map(toTx);
  const trades = txs.filter((t) => t.type === "buy" || t.type === "sell" || t.type === "split")
    .map((t) => ({ date: t.date, type: t.type, quantity: t.quantity, price: t.price, amount: t.amount }));
  const headers = { "Cache-Control": "private, max-age=300" };

  if (local || !/^[A-Z0-9.\-]{1,15}$/.test(symbol)) {
    return NextResponse.json({ points: [], trades, cost, note: "No hay historial de precios para este instrumento: se muestran solo sus operaciones." }, { headers });
  }
  const today = day(Date.now());
  const firstBuy = txs.find((t) => t.type === "buy" || t.type === "transfer_in")?.date;
  const from = firstBuy ? day(Date.parse(firstBuy) - 14 * 86400_000) : day(Date.now() - 180 * 86400_000);
  const crypto = isCryptoPosition(sp.get("t"), pf?.platform);
  const { series, missing } = crypto
    ? { series: await getCryptoSeries([symbol], from, today), missing: [] as string[] }
    : await getSeries([symbol], from, today, 1);
  const s = series[symbol] ?? [];
  if (!s.length) {
    return NextResponse.json({ points: [], trades, cost, retry: missing.length > 0, note: missing.length ? "Trayendo el historial de precios…" : "El proveedor no tiene historial para este ticker." });
  }
  // Días con cotización (como mucho ~250 puntos), más los días con operaciones y hoy.
  const inRange = s.filter((x) => x.date >= from).map((x) => x.date);
  const step = Math.max(1, Math.ceil(inRange.length / 250));
  const dates = [...inRange.filter((_, i) => i % step === 0), ...trades.map((t) => t.date), today];
  const points = positionHistory(quantity, txs, dates, s, livePrice);
  const last = points.at(-1);
  if (last && last.date === today && livePrice != null) { last.price = livePrice; last.value = livePrice * quantity; }
  return NextResponse.json({ points, trades, cost, note: null }, { headers });
}
