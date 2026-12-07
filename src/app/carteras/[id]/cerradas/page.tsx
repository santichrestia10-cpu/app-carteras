import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import ClosedList from "@/components/ClosedList";
import { loadClosed, loadPortfolio } from "@/lib/data";

export const metadata = { title: "Posiciones cerradas" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ver?: string }> }) {
  const { id } = await params;
  const { ver } = await searchParams;
  const v = await loadPortfolio(id, { benchmark: false });
  if (!v) notFound();
  const { closed, openRealized } = await loadClosed(v);
  return (
    <main className="page wide with-nav">
      <TopBar title="Posiciones cerradas" subtitle={`${v.portfolio.name} · ${closed.length} ${closed.length === 1 ? "cerrada" : "cerradas"}`} back={`/carteras/${id}/posiciones`} />
      <ClosedList closed={closed} openRealized={openRealized} currency={v.portfolio.base_currency} benchmark={v.benchmark.symbol} portfolioId={id} initialOpen={ver ?? null} />
    </main>
  );
}
