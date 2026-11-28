import Link from "next/link";
import { redirect } from "next/navigation";
import TopBar from "@/components/TopBar";
import ReportDownload from "@/components/ReportDownload";
import { money, moneySigned, pct, tone } from "@/lib/format";
import { periodLabel } from "@/lib/monthlyReport";
import type { SummaryFacts, SummaryText } from "@/lib/summary";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Reportes mensuales" };

type Row = { id: string; period: string; facts: SummaryFacts; text: SummaryText | null; emailed_at: string | null };

/** Historial de reportes mensuales: un renglón por mes, para comparar cómo viene el patrimonio. */
export default async function Page() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data } = await supabase.from("reports").select("id, period, facts, text, emailed_at").order("period", { ascending: false }).limit(60);
  const rows = (data ?? []) as Row[];

  return (
    <main className="page wide">
      <TopBar title="Reportes mensuales" subtitle="Tu patrimonio, mes a mes" back="/cuenta" />
      {!rows.length ? (
        <div className="card empty">
          Todavía no hay reportes. El primero se arma el día 1 del mes que viene, si tenés activado el reporte mensual en <Link href="/cuenta">Mi cuenta</Link>.
        </div>
      ) : (
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table className="table">
            <thead><tr><th>Mes</th><th>Patrimonio</th><th>Vs mes anterior</th><th>Resultado vs aportes</th><th>Mail</th><th>Descargar</th></tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const prev = rows[i + 1]?.facts;
                // Solo se compara contra el mes anterior si es la misma moneda.
                const diff = prev && prev.currency === r.facts.currency && prev.total > 0 ? r.facts.total - prev.total : null;
                const label = periodLabel(r.period);
                return (
                  <tr key={r.id}>
                    <td style={{ textTransform: "capitalize" }}>{label}</td>
                    <td className="strong">{money(r.facts.total, r.facts.currency)}</td>
                    <td className={tone(diff)}>{diff != null ? `${moneySigned(diff, r.facts.currency)} (${pct(diff / prev!.total)})` : "—"}</td>
                    <td className={tone(r.facts.net)}>{r.facts.net != null ? `${moneySigned(r.facts.net, r.facts.currency)}${r.facts.netPct != null ? ` (${pct(r.facts.netPct)})` : ""}` : "—"}</td>
                    <td className="muted">{r.emailed_at ? "Enviado" : "No enviado"}</td>
                    <td><ReportDownload facts={r.facts} text={r.text} label={label} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="xs muted" style={{ margin: 0 }}>Cada reporte guarda la foto del patrimonio del día en que se armó. “Vs mes anterior” incluye los aportes y retiros que hayas hecho en el mes.</p>
    </main>
  );
}
