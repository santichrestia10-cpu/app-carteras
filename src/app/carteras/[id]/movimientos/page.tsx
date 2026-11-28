import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import Movements from "@/components/Movements";
import { loadPortfolio } from "@/lib/data";

export const metadata = { title: "Movimientos" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ticker?: string; grupo?: string }> }) {
  const { id } = await params;
  const { ticker, grupo } = await searchParams;
  const v = await loadPortfolio(id, { benchmark: false });
  if (!v) notFound();
  return (
    <main className="page wide with-nav">
      <TopBar title="Movimientos" subtitle={v.portfolio.name} back={`/carteras/${id}`} />
      <Movements key={`${ticker ?? ""}-${grupo ?? ""}`} portfolioId={id} currency={v.portfolio.base_currency} transactions={[...v.transactions].reverse()} initialTicker={ticker ?? ""} initialGroup={grupo ?? ""} />
    </main>
  );
}
