import Link from "next/link";
import { listPortfolios, loadPortfolio } from "@/lib/data";
import { money, moneySigned, pct, date, tone } from "@/lib/format";
import { ASSET_TYPE_LABEL } from "@/lib/model";
import { createClient } from "@/lib/supabase/server";
import { Clock, Plus, User } from "@/components/icons";
import { colorFor } from "@/components/colors";
import { PrivacyToggle } from "@/components/Privacy";
import SegBar from "@/components/SegBar";
import SummaryPicker from "@/components/SummaryPicker";
import { periodLabel } from "@/lib/period";

/** Hasta cuántas carteras se muestra un botón por cartera en la tarjeta del resumen con IA. */
const AI_CHIPS = 3;

export const metadata = { title: "Mis carteras" };

export default async function Home() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const portfolios = await listPortfolios();
  // Reporte mensual todavía sin abrir: se avisa acá aunque el dispositivo no tenga notificaciones activadas.
  const { data: newReport } = await supabase.from("reports").select("id, period").is("seen_at", null).order("period", { ascending: false }).limit(1).maybeSingle();
  const views = (await Promise.all(portfolios.map((p) => loadPortfolio(p.id, { benchmark: false })))).filter((v) => v != null);
  const withData = views.filter((v) => v.valuation.total > 0);
  const byCurrency = new Map<string, number>();
  withData.forEach((v) => byCurrency.set(v.portfolio.base_currency, (byCurrency.get(v.portfolio.base_currency) ?? 0) + v.valuation.total));
  // Variación de hoy sumando todas las carteras (por moneda).
  const todayBy = new Map<string, { change: number; prev: number }>();
  withData.forEach((v) => {
    if (v.valuation.dayChange == null) return;
    const cur = v.portfolio.base_currency;
    const t = todayBy.get(cur) ?? { change: 0, prev: 0 };
    t.change += v.valuation.dayChange;
    t.prev += v.valuation.total - v.valuation.dayChange;
    todayBy.set(cur, t);
  });
  const stale = views.filter((v) => v.daysSinceDocument != null && v.daysSinceDocument > 14);
  const name = (user?.user_metadata?.name as string | undefined) || user?.email?.split("@")[0] || "";

  return (
    <main className="page wide">
      <header className="row" style={{ alignItems: "center" }}>
        <div className="stack-sm" style={{ gap: 2 }}>
          <span className="small muted">Hola,</span>
          <span style={{ fontFamily: "var(--display)", fontSize: 24, fontWeight: 600 }}>{name}</span>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <PrivacyToggle />
          <Link href="/cuenta" className="icon-btn" aria-label="Mi cuenta" title="Mi cuenta"><User size={20} /></Link>
        </div>
      </header>

      {newReport && (
        <Link href={`/reportes/${newReport.id}`} className="report-banner">
          <span className="report-banner-dot" aria-hidden="true" />
          <span className="stack-sm" style={{ gap: 2, minWidth: 0, flex: 1 }}>
            <b>Tu reporte de {periodLabel(newReport.period as string)} está listo</b>
            <span className="xs">Miralo acá o descargalo en PDF.</span>
          </span>
          <span className="strong small" style={{ flex: "none" }}>Ver <span aria-hidden="true">→</span></span>
        </Link>
      )}

      <div className="home-grid">
      <div className="home-side">
      <section className="card dark stack-sm" style={{ padding: 22, borderRadius: 20 }}>
        <span className="label muted">Patrimonio total</span>
        {byCurrency.size === 0 && <span className="big">—</span>}
        {[...byCurrency].map(([cur, total]) => {
          const t = todayBy.get(cur);
          return (
            <div key={cur} className="stack-sm" style={{ gap: 4 }}>
              <span className="big">{money(total, cur)}</span>
              {t && <span className={`small strong ${tone(t.change)}`} style={{ color: t.change > 0 ? "#4ade80" : t.change < 0 ? "#f87171" : undefined }}>Hoy {moneySigned(t.change, cur)} ({pct(t.prev ? t.change / t.prev : null)})</span>}
            </div>
          );
        })}
        {withData.length > 1 && [...byCurrency].map(([cur, total]) => (
          <div key={`mix-${cur}`} className="stack-sm" style={{ gap: 6, marginTop: 6 }}>
            <SegBar thin track="rgba(255,255,255,.12)" label="Cómo se reparte entre tus carteras"
              segments={withData.filter((v) => v.portfolio.base_currency === cur).map((v, i) => ({ key: v.portfolio.id, label: v.portfolio.name, weight: v.valuation.total / total, color: ["#93c5fd", "#fcd34d", "#86efac", "#f9a8d4", "#c4b5fd"][i % 5], detail: money(v.valuation.total, cur) }))} />
            <div className="xs" style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", opacity: 0.85 }}>
              {withData.filter((v) => v.portfolio.base_currency === cur).map((v, i) => (
                <span key={v.portfolio.id} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <i className="dot" style={{ background: ["#93c5fd", "#fcd34d", "#86efac", "#f9a8d4", "#c4b5fd"][i % 5] }} />{v.portfolio.name} {pct(v.valuation.total / total, false)}
                </span>
              ))}
            </div>
          </div>
        ))}
        <span className="small muted">{withData.length} {withData.length === 1 ? "cartera" : "carteras"} con datos{views.some((v) => v.hasLivePrices) ? " · precios en vivo" : ""}</span>
      </section>

      {withData.length > 0 && (
        <section className="ai-card" aria-labelledby="resumen-ia">
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <span className="ai-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 2l1.9 5.6a3 3 0 0 0 1.9 1.9L21.4 11l-5.6 1.9a3 3 0 0 0-1.9 1.9L12 20.4l-1.9-5.6a3 3 0 0 0-1.9-1.9L2.6 11l5.6-1.5a3 3 0 0 0 1.9-1.9z" /><path d="M19 15.5l.7 2a1.5 1.5 0 0 0 .9.9l1.9.6-1.9.7a1.5 1.5 0 0 0-.9.9l-.7 1.9-.6-1.9a1.5 1.5 0 0 0-.9-.9l-2-.7 2-.6a1.5 1.5 0 0 0 .9-.9z" /></svg>
            </span>
            <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
              <span className="ai-tag">Con IA</span>
              <h2 id="resumen-ia" style={{ margin: 0, fontSize: 18, fontFamily: "var(--display)", fontWeight: 600, letterSpacing: "-0.01em" }}>Resumen ejecutivo</h2>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.45, opacity: 0.9 }}>Lo importante de tus inversiones en un minuto, para leer acá o descargar en PDF.</p>
          {/* Hasta AI_CHIPS carteras, un botón por cartera. Con más, en la compu pasan a un desplegable para que
              la tarjeta no crezca; en el celular siguen como una fila que se desliza. */}
          <nav className={`ai-chips${withData.length > AI_CHIPS ? " many" : ""}`} aria-label="Generar el resumen de">
            {withData.length > 1 && <Link href="/resumen?de=todo" className="ai-chip main">Todo el patrimonio <span aria-hidden="true">→</span></Link>}
            {withData.map((v) => <Link key={v.portfolio.id} href={`/resumen?de=${v.portfolio.id}`} className={`ai-chip${withData.length === 1 ? " main" : " one"}`}>{v.portfolio.name}</Link>)}
            {withData.length > AI_CHIPS && <SummaryPicker options={withData.map((v) => ({ id: v.portfolio.id, name: v.portfolio.name }))} />}
          </nav>
        </section>
      )}

      </div>
      <div className="home-main">
      <h2 className="h2" style={{ fontSize: 18 }}>Mis carteras</h2>
      <div className="stack cards-grid">
        {views.map((v) => (
          <Link key={v.portfolio.id} href={`/carteras/${v.portfolio.id}`} className="card card-link stack">
            <div className="row" style={{ alignItems: "flex-start" }}>
              <div style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: "var(--accent-soft)", color: "var(--accent)", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" }}>
                  {v.portfolio.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                </div>
                <div className="stack-sm ellipsis" style={{ gap: 2 }}>
                  <span className="strong ellipsis">{v.portfolio.name}</span>
                  <span className="small muted">{[v.portfolio.platform, v.portfolio.base_currency].filter(Boolean).join(" · ")}</span>
                </div>
              </div>
              <span className="strong num" style={{ fontFamily: "var(--display)", fontSize: 17 }}>{v.valuation.total ? money(v.valuation.total, v.portfolio.base_currency) : "—"}</span>
            </div>
            {v.valuation.total > 0 && (
              <SegBar thin label={`Composición de ${v.portfolio.name}`}
                segments={v.valuation.byAssetType.map((g) => ({ key: g.key, label: ASSET_TYPE_LABEL[g.key], weight: g.weight, color: colorFor(g.key), detail: money(g.value, v.portfolio.base_currency) }))} />
            )}
            {v.valuation.dayChange != null && (
              <div className="row small"><span className="muted">Hoy</span><span className={`strong ${tone(v.valuation.dayChange)}`}>{moneySigned(v.valuation.dayChange, v.portfolio.base_currency)} ({pct(v.valuation.dayChangePct)})</span></div>
            )}
            {v.net != null && (
              <div className="row small"><span className="muted">vs aportes</span><span className={`strong ${tone(v.net)}`}>{moneySigned(v.net, v.portfolio.base_currency)}{v.netPct != null ? ` (${pct(v.netPct)})` : ""}</span></div>
            )}
            <div className="row xs muted">
              <span>{v.lastSnapshot ? `Último corte: ${date(v.lastSnapshot.as_of)}` : "Sin documentos cargados"}</span>
              <span style={{ color: "var(--warn-text)", fontWeight: 500 }}>{v.lastSnapshot ? "Actualizar" : "Cargar"}</span>
            </div>
          </Link>
        ))}

        <Link href="/carteras/nueva" className="card-link" style={{ border: "1.5px dashed var(--dash)", borderRadius: 16, padding: "20px 16px", display: "flex", gap: 14, alignItems: "center" }}>
          <div className="icon-btn" style={{ width: 40, height: 40, color: "var(--accent)" }}><Plus size={18} /></div>
          <div className="stack-sm" style={{ gap: 3 }}>
            <span className="strong">Agregar cartera</span>
            <span className="small muted" style={{ lineHeight: 1.4 }}>Subí el resumen o los balances de cualquier broker o banco: Excel, CSV o PDF.</span>
          </div>
        </Link>
      </div>

      </div>
      </div>

      {stale.map((v) => (
        <div key={v.portfolio.id} className="card" style={{ display: "flex", gap: 12, alignItems: "center", marginTop: "auto" }}>
          <span style={{ color: "var(--warn-text)" }}><Clock size={20} /></span>
          <span className="small" style={{ lineHeight: 1.4 }}>{v.portfolio.name} no recibe documentos hace {v.daysSinceDocument} días. Los dividendos e intereses de ese período no están incluidos.</span>
        </div>
      ))}
    </main>
  );
}
