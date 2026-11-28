/** Meses de los reportes mensuales ("2026-11"). */

/** El mes que cierra: el reporte del 1/12 es el de noviembre ("2026-11"). */
export function periodOf(today: string): string {
  const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

/** "noviembre de 2026". */
export const periodLabel = (period: string) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
