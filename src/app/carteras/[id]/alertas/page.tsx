import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import AlertsManager from "@/components/AlertsManager";
import { loadPortfolio } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import type { AlertKind } from "@/lib/alerts";

export const metadata = { title: "Alertas" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const [v, { data: alerts }, { data: events }] = await Promise.all([
    loadPortfolio(id, { benchmark: false }),
    supabase.from("alerts").select("id, kind, symbol, threshold, active, triggered_at, created_at").eq("portfolio_id", id).order("created_at", { ascending: false }),
    supabase.from("alert_events").select("id, title, body, created_at, read_at").eq("portfolio_id", id).order("created_at", { ascending: false }).limit(20),
  ]);
  if (!v) notFound();
  const positions = v.valuation.positions.map((p) => ({ symbol: p.symbol, price: p.price, live: p.priceSource === "live", changePct: p.changePct }));
  return (
    <main className="page with-nav">
      <TopBar title="Alertas" subtitle={v.portfolio.name} back={`/carteras/${id}`} />
      <AlertsManager
        portfolioId={id}
        currency={v.portfolio.base_currency}
        positions={positions}
        alerts={(alerts ?? []).map((a) => ({ ...a, kind: a.kind as AlertKind, threshold: Number(a.threshold) }))}
        events={events ?? []}
        portfolioDayPct={v.valuation.dayChangePct}
      />
    </main>
  );
}
