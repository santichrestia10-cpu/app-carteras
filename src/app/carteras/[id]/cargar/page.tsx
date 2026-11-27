import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import Uploader from "@/components/Uploader";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Cargar documentos" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: p } = await supabase.from("portfolios").select("name, base_currency").eq("id", id).maybeSingle();
  if (!p) notFound();
  return (
    <main className="page">
      <TopBar title="Cargar documentos" subtitle={p.name} back={`/carteras/${id}`} />
      <Uploader portfolioId={id} currency={p.base_currency} aiEnabled={Boolean(process.env.ANTHROPIC_API_KEY)} />
    </main>
  );
}
