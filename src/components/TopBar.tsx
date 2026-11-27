import Link from "next/link";
import { Back, Upload } from "./icons";

export default function TopBar({ title, subtitle, back, uploadHref, right }: { title: string; subtitle?: string | null; back: string; uploadHref?: string; right?: React.ReactNode }) {
  return (
    <header className="topbar">
      <Link href={back} className="icon-btn ghost" aria-label="Volver"><Back /></Link>
      <div className="titles">
        <span className="title">{title}</span>
        {subtitle && <span className="small muted ellipsis">{subtitle}</span>}
      </div>
      {right}
      {uploadHref && <Link href={uploadHref} className="icon-btn primary" aria-label="Cargar documentos" title="Cargar documentos"><Upload size={20} /></Link>}
    </header>
  );
}
