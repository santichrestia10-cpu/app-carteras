import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import ClosedList from "@/components/ClosedList";
import { loadClosed, loadPortfolio } from "@/lib/data";
import { classify, salesForTax, type LossCandidate } from "@/lib/tax";

export const metadata = { title: "Posiciones cerradas" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ver?: string }> }) {
  const { id } = await params;
  const { ver } = await searchParams;
  const v = await loadPortfolio(id, { benchmark: false });
  if (!v) notFound();
  const { closed, openRealized, meta, profile } = await loadClosed(v);
  const ctx = { baseCurrency: v.portfolio.base_currency, platform: v.portfolio.platform };
  const taxSales = salesForTax(closed, openRealized, (s) => meta[s] ?? { assetType: "other", currency: null }, ctx);
  // Dividendos e intereses cobrados por año (informativo en la tarjeta de impuestos).
  const incomeByYear: Record<string, number> = {};
  for (const t of v.transactions) if (t.type === "dividend" || t.type === "interest") incomeByYear[t.date.slice(0, 4)] = (incomeByYear[t.date.slice(0, 4)] ?? 0) + (t.amount ?? 0);
  // Posiciones abiertas con pérdida: candidatas a vender para compensar ganancia gravada.
  const candidates: LossCandidate[] = v.valuation.positions
    .filter((p) => p.pnl != null && p.pnl < 0)
    .map((p) => ({ symbol: p.symbol, pnl: p.pnl!, cls: classify(p.symbol, p.assetType, p.currency ?? null, ctx) }));
  return (
    <main className="page wide with-nav">
      <TopBar title="Posiciones cerradas" subtitle={`${v.portfolio.name} · ${closed.length} ${closed.length === 1 ? "cerrada" : "cerradas"}`} back={`/carteras/${id}/posiciones`} />
      <ClosedList closed={closed} openRealized={openRealized} currency={v.portfolio.base_currency} benchmark={v.benchmark.symbol} portfolioId={id} initialOpen={ver ?? null}
        taxSales={taxSales} taxProfile={profile} incomeByYear={incomeByYear} candidates={candidates} />
    </main>
  );
}
