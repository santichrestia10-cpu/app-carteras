import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import PortfolioForm from "@/components/PortfolioForm";
import DeletePortfolio from "@/components/DeletePortfolio";
import ShareManager from "@/components/ShareManager";
import { updatePortfolio } from "@/app/actions";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Ajustes de la cartera" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: p }, { data: shares }] = await Promise.all([
    supabase.from("portfolios").select("name, platform, base_currency, benchmark").eq("id", id).maybeSingle(),
    supabase.from("shares").select("id, token, label, created_at, last_viewed_at").eq("portfolio_id", id).is("revoked_at", null).order("created_at", { ascending: false }),
  ]);
  if (!p) notFound();
  return (
    <main className="page">
      <TopBar title="Ajustes" subtitle={p.name} back={`/carteras/${id}`} />
      <PortfolioForm action={updatePortfolio.bind(null, id)} submitLabel="Guardar cambios" defaults={p} />
      <ShareManager portfolioId={id} shares={shares ?? []} />
      <DeletePortfolio id={id} name={p.name} />
    </main>
  );
}
