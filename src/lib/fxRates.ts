import "server-only";
/**
 * Tipos de cambio históricos. Para pesos argentinos se usa el dólar MEP
 * ("bolsa") de argentinadatos.com, público y gratuito. Se guarda en la caché
 * de Next durante 12 horas para no pedirlo en cada carga.
 */
import { rateFromSeries, type RateFn } from "./fx";

type Point = { date: string; rate: number };

async function mepSeries(): Promise<Point[]> {
  try {
    const res = await fetch("https://api.argentinadatos.com/v1/cotizaciones/dolares/bolsa", { next: { revalidate: 43200 } });
    if (!res.ok) return [];
    const rows = (await res.json()) as { compra?: number; venta?: number; fecha?: string }[];
    return rows
      .filter((r) => r.fecha && (r.venta || r.compra))
      .map((r) => ({ date: r.fecha!, rate: Number(r.venta || r.compra) }))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}

/**
 * Arma la función de tipo de cambio para una carga. `docRates` son los tipos
 * informados en los propios documentos (ej. "TC USD MEP" de Inviu): mandan en
 * la fecha del corte. Para otras fechas, el histórico; si no hay, el del documento.
 */
export async function rateFunction(currencies: string[], docRates: Record<string, number>, asOf: string | null): Promise<RateFn> {
  const ars = currencies.includes("ARS") ? await mepSeries() : [];
  return (currency, date) => {
    if (currency === "ARS") {
      if (docRates.ARS && (!date || date === asOf || !ars.length)) return docRates.ARS;
      return rateFromSeries(ars, date) ?? docRates.ARS ?? null;
    }
    return docRates[currency] ?? null;
  };
}
