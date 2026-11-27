import { date } from "@/lib/format";

/** Nombre del export en cada plataforma conocida; si no, uno genérico. */
const NAMES: Record<string, [string, string, string]> = {
  pershing: ["Holdings", "Unrealized Gain/Loss", "History"],
  invertironline: ["Tenencia", "Resultados", "Movimientos"],
  balanz: ["Tenencia", "Resultados", "Movimientos"],
};

export default function UploadGuide({ platform, since }: { platform: string | null; since: string | null }) {
  const [holdings, gains, history] = NAMES[(platform ?? "").toLowerCase()] ?? ["Tenencias", "Costos", "Movimientos"];
  return (
    <div className="card small" style={{ lineHeight: 1.6 }}>
      <b>Subí en Excel, del mismo día:</b>
      <div>1. {holdings} <span className="xs" style={{ color: "var(--neg)" }}>(obligatorio)</span></div>
      <div>2. {gains}</div>
      <div>3. {history}{since ? ` desde el ${date(since)}` : " desde el inicio"}</div>
    </div>
  );
}
