import BottomNav from "@/components/BottomNav";

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      {children}
      <BottomNav id={id} />
    </>
  );
}
