import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import PortfolioForm from "@/components/PortfolioForm";
import DeletePortfolio from "@/components/DeletePortfolio";
import { updatePortfolio } from "@/app/actions";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Ajustes de la cartera" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: p } = await supabase.from("portfolios").select("name, platform, base_currency, benchmark").eq("id", id).maybeSingle();
  if (!p) notFound();
  return (
    <main className="page">
      <TopBar title="Ajustes" subtitle={p.name} back={`/carteras/${id}`} />
      <PortfolioForm action={updatePortfolio.bind(null, id)} submitLabel="Guardar cambios" defaults={p} />
      <DeletePortfolio id={id} name={p.name} />
    </main>
  );
}
