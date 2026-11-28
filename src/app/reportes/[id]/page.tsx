import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import TopBar from "@/components/TopBar";
import MarkSeen from "@/components/MarkSeen";
import ReportDownload from "@/components/ReportDownload";
import SummaryView from "@/components/SummaryView";
import { moneySigned, pct, tone } from "@/lib/format";
import { periodLabel } from "@/lib/period";
import type { SummaryFacts, SummaryText } from "@/lib/summary";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Reporte mensual" };

type Row = { id: string; period: string; facts: SummaryFacts; text: SummaryText | null; seen_at: string | null };

/** Un reporte mensual guardado: se ve igual que el resumen ejecutivo y se puede descargar en PDF. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/reportes/${id}`);
  const { data } = await supabase.from("reports").select("id, period, facts, text, seen_at").eq("id", id).maybeSingle();
  if (!data) notFound();
  const r = data as Row;
  const { data: prevRow } = await supabase.from("reports").select("facts").lt("period", r.period).order("period", { ascending: false }).limit(1).maybeSingle();
  const prev = prevRow?.facts as SummaryFacts | undefined;
  const diff = prev && prev.currency === r.facts.currency && prev.total > 0 ? r.facts.total - prev.total : null;
  const label = periodLabel(r.period);

  return (
    <main className="page wide">
      <TopBar title={`Reporte de ${label}`} subtitle="Tu patrimonio al cierre del mes" back="/reportes" />
      {!r.seen_at && <MarkSeen id={r.id} />}
      {diff != null && (
        <div className="card row" style={{ alignItems: "center" }}>
          <span className="small muted">Contra el reporte anterior</span>
          <span className={`strong num ${tone(diff)}`}>{moneySigned(diff, r.facts.currency)} ({pct(diff / prev!.total)})</span>
        </div>
      )}
      <SummaryView facts={r.facts} text={r.text}
        actions={<>
          <ReportDownload facts={r.facts} text={r.text} label={label} variant="button" />
          <Link href="/reportes" className="btn" style={{ flex: 1 }}>Todos los reportes</Link>
        </>} />
    </main>
  );
}
