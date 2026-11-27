import { redirect } from "next/navigation";
import TopBar from "@/components/TopBar";
import AccountPanel from "@/components/AccountPanel";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Mi cuenta" };

export default async function Page() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return (
    <main className="page">
      <TopBar title="Mi cuenta" subtitle={user.email} back="/" />
      <AccountPanel email={user.email ?? ""} name={(user.user_metadata?.name as string | undefined) ?? ""} />
    </main>
  );
}
