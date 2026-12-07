import { notFound } from "next/navigation";
import Link from "next/link";
import TopBar from "@/components/TopBar";
import { Check } from "@/components/icons";
import PositionsList from "@/components/PositionsList";
import { loadPortfolio } from "@/lib/data";

export const metadata = { title: "Posiciones" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tipo?: string; orden?: string; ver?: string }> }) {
  const { id } = await params;
  const q = await searchParams;
  const v = await loadPortfolio(id, { benchmark: false });
  if (!v) notFound();
  const tradeCounts: Record<string, number> = {};
  v.transactions.forEach((t) => { if (t.symbol) tradeCounts[t.symbol] = (tradeCounts[t.symbol] ?? 0) + 1; });
  return (
    <main className="page wide with-nav">
      <TopBar title="Posiciones" subtitle={`${v.portfolio.name} · ${v.valuation.positions.length} abiertas`} back={`/carteras/${id}`} />
      {/* En la compu, "Cerradas" está en la barra lateral. */}
      <Link href={`/carteras/${id}/cerradas`} className="card row tap phone-only" style={{ textDecoration: "none", color: "inherit", alignItems: "center", padding: "12px 16px" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}><Check size={18} /><span className="small strong">Mis ganancias</span></span>
        <span className="small muted">Lo que ganaste o perdiste con lo que vendiste ›</span>
      </Link>
      <PositionsList key={`${q.tipo ?? ""}-${q.orden ?? ""}-${q.ver ?? ""}`} portfolioId={id} currency={v.portfolio.base_currency} positions={v.valuation.positions} notes={v.notes} tradeCounts={tradeCounts}
        initialType={q.tipo ?? ""} initialSort={q.orden ?? "value"} initialOpen={q.ver ?? null} />
    </main>
  );
}
