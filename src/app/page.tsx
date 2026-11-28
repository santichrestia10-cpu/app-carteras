import Link from "next/link";
import { listPortfolios, loadPortfolio } from "@/lib/data";
import { money, moneySigned, pct, date, tone } from "@/lib/format";
import { ASSET_TYPE_LABEL } from "@/lib/model";
import { createClient } from "@/lib/supabase/server";
import { Clock, Plus, User } from "@/components/icons";
import { colorFor } from "@/components/colors";
import { PrivacyToggle } from "@/components/Privacy";
import SegBar from "@/components/SegBar";

export const metadata = { title: "Mis carteras" };

export default async function Home() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const portfolios = await listPortfolios();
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
        <section className="card ai-card" aria-labelledby="resumen-ia">
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <span aria-hidden="true" style={{ width: 40, height: 40, borderRadius: 10, background: "var(--accent)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flex: "none" }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 2l1.9 5.6a3 3 0 0 0 1.9 1.9L21.4 11l-5.6 1.9a3 3 0 0 0-1.9 1.9L12 20.4l-1.9-5.6a3 3 0 0 0-1.9-1.9L2.6 11l5.6-1.5a3 3 0 0 0 1.9-1.9z" /><path d="M19 15.5l.7 2a1.5 1.5 0 0 0 .9.9l1.9.6-1.9.7a1.5 1.5 0 0 0-.9.9l-.7 1.9-.6-1.9a1.5 1.5 0 0 0-.9-.9l-2-.7 2-.6a1.5 1.5 0 0 0 .9-.9z" /></svg>
            </span>
            <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
              <h2 id="resumen-ia" className="strong" style={{ margin: 0, fontSize: 16 }}>Resumen ejecutivo con IA</h2>
              <span className="small muted" style={{ lineHeight: 1.4 }}>Lo importante de tus inversiones en un minuto, para leer acá o descargar en PDF.</span>
            </div>
          </div>
          <nav className="chips" aria-label="Generar el resumen de">
            {withData.length > 1 && <Link href="/resumen?de=todo" className="chip" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none", background: "var(--ink)", borderColor: "var(--ink)", color: "#fff" }}>Todo el patrimonio</Link>}
            {withData.map((v) => <Link key={v.portfolio.id} href={`/resumen?de=${v.portfolio.id}`} className="chip" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none", color: "inherit" }}>{v.portfolio.name}</Link>)}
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
              <span style={{ color: "#b45309", fontWeight: 500 }}>{v.lastSnapshot ? "Actualizar" : "Cargar"}</span>
            </div>
          </Link>
        ))}

        <Link href="/carteras/nueva" className="card-link" style={{ border: "1.5px dashed #b8c0cc", borderRadius: 16, padding: "20px 16px", display: "flex", gap: 14, alignItems: "center" }}>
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
          <span style={{ color: "#b45309" }}><Clock size={20} /></span>
          <span className="small" style={{ lineHeight: 1.4 }}>{v.portfolio.name} no recibe documentos hace {v.daysSinceDocument} días. Los dividendos e intereses de ese período no están incluidos.</span>
        </div>
      ))}
    </main>
  );
}
