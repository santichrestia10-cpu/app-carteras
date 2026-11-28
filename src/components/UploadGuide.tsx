import { date } from "@/lib/format";
import { findGuide, GENERIC, type GuideFile } from "@/lib/platformGuides";
import PlatformPicker from "./PlatformPicker";

/**
 * Qué subir y de dónde sacarlo, según la plataforma de la cartera: cada archivo
 * lleva el camino de menús y un link a la pantalla de descarga (o al portal).
 */
export default function UploadGuide({ portfolioId, platform, since }: { portfolioId: string; platform: string | null; since: string | null }) {
  const guide = findGuide(platform);
  const files: GuideFile[] = guide?.files ?? GENERIC;
  const from = since ? `desde el ${date(since)}` : "desde el inicio";
  const single = files.length === 1;
  return (
    <div className="card small stack-sm" style={{ lineHeight: 1.5, gap: 10 }}>
      <div className="row" style={{ alignItems: "center", gap: 8 }}>
        <b>{single ? "Subí este archivo:" : "Subí, del mismo día:"}</b>
        <PlatformPicker portfolioId={portfolioId} platform={guide?.name ?? platform ?? ""} known={Boolean(guide)} />
      </div>
      <ol className="guide-list">
        {files.map((f, i) => {
          return (
            <li key={i}>
              <div>
                <span className="strong">{f.name}</span>
                {f.role === "history" && <span className="muted"> {from}</span>}
                {f.required && <span className="xs" style={{ color: "var(--neg)" }}> (obligatorio)</span>}
              </div>
              {f.where && <div className="xs muted">{f.where}</div>}
              {single && <div className="xs muted">Período: {since ? `desde el ${date(since)} hasta hoy` : "desde cuando quieras empezar el seguimiento hasta hoy"}.</div>}
              {f.fileHint && <div className="xs muted">Se descarga como <span style={{ fontFamily: "ui-monospace, monospace" }}>{f.fileHint}</span></div>}
              {f.url && <a className="guide-link" href={f.url} target="_blank" rel="noopener noreferrer">Ir a la descarga ↗</a>}
            </li>
          );
        })}
      </ol>
      {guide?.portal && files.some((f) => !f.url) && (
        <a className="guide-link" style={{ alignSelf: "flex-start", marginTop: 0 }} href={guide.portal} target="_blank" rel="noopener noreferrer">Abrir {guide.name} ↗</a>
      )}
      {guide?.note && <div className="xs muted">{guide.note}</div>}
      {!guide && <div className="xs muted">Elegí la plataforma arriba para ver el nombre exacto de cada archivo y dónde descargarlo.</div>}
    </div>
  );
}
