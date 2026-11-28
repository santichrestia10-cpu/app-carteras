import { redirect } from "next/navigation";
import TopBar from "@/components/TopBar";
import AccountPanel from "@/components/AccountPanel";
import ReportSettings from "@/components/ReportSettings";
import { mailConfigured } from "@/lib/mail";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Mi cuenta" };

export default async function Page() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // Si las tablas del reporte todavía no existen, las consultas vuelven vacías y la pantalla funciona igual.
  const [{ data: prefs }, { count }] = await Promise.all([
    supabase.from("report_prefs").select("monthly").eq("owner", user.id).maybeSingle(),
    supabase.from("reports").select("id", { count: "exact", head: true }),
  ]);
  return (
    <main className="page">
      <TopBar title="Mi cuenta" subtitle={user.email} back="/" />
      <AccountPanel email={user.email ?? ""} name={(user.user_metadata?.name as string | undefined) ?? ""}>
        <ReportSettings email={user.email ?? ""} enabled={Boolean(prefs?.monthly)} mailReady={mailConfigured()} count={count ?? 0} />
      </AccountPanel>
    </main>
  );
}
