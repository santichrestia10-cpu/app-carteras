import TopBar from "@/components/TopBar";
import PortfolioForm from "@/components/PortfolioForm";
import { createPortfolio } from "@/app/actions";

export const metadata = { title: "Nueva cartera" };

export default function Page() {
  return (
    <main className="page">
      <TopBar title="Nueva cartera" back="/" />
      <PortfolioForm action={createPortfolio} submitLabel="Crear y cargar documentos" />
    </main>
  );
}
