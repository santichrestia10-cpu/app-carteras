import TopBar from "@/components/TopBar";
import ExecutiveSummary from "@/components/ExecutiveSummary";
import { listPortfolios } from "@/lib/data";

export const metadata = { title: "Resumen ejecutivo" };

export default async function Page({ searchParams }: { searchParams: Promise<{ de?: string }> }) {
  const { de } = await searchParams;
  const portfolios = await listPortfolios();
  const scope = de && portfolios.some((p) => p.id === de) ? de : "todo";
  return (
    <main className="page wide">
      <TopBar title="Resumen ejecutivo" subtitle="Lo importante, en un minuto" back="/" />
      <ExecutiveSummary key={scope} scope={scope} options={[...(portfolios.length > 1 ? [{ id: "todo", name: "Todo el patrimonio" }] : []), ...portfolios.map((p) => ({ id: p.id, name: p.name }))]} />
    </main>
  );
}
