import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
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
      <PositionsList key={`${q.tipo ?? ""}-${q.orden ?? ""}-${q.ver ?? ""}`} portfolioId={id} currency={v.portfolio.base_currency} positions={v.valuation.positions} notes={v.notes} tradeCounts={tradeCounts}
        initialType={q.tipo ?? ""} initialSort={q.orden ?? "value"} initialOpen={q.ver ?? null} />
    </main>
  );
}
