import { notFound } from "next/navigation";
import TopBar from "@/components/TopBar";
import Uploader from "@/components/Uploader";
import UploadGuide from "@/components/UploadGuide";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Cargar documentos" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: p }, { data: snap }, { data: tx }] = await Promise.all([
    supabase.from("portfolios").select("name, base_currency, platform").eq("id", id).maybeSingle(),
    supabase.from("snapshots").select("as_of").eq("portfolio_id", id).eq("source", "document").order("as_of", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("transactions").select("date").eq("portfolio_id", id).order("date", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!p) notFound();
  return (
    <main className="page">
      <TopBar title="Cargar documentos" subtitle={p.name} back={`/carteras/${id}`} />
      <UploadGuide portfolioId={id} platform={p.platform} since={tx?.date ?? snap?.as_of ?? null} />
      <Uploader portfolioId={id} currency={p.base_currency} aiEnabled={Boolean(process.env.ANTHROPIC_API_KEY)} />
    </main>
  );
}
