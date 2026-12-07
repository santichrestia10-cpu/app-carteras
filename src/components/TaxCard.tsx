"use client";
import { useMemo, useState, useTransition } from "react";
import { setTaxProfile } from "@/app/actions";
import { estimateTax, harvestIdeas, TAX_PROFILE_LABEL, TAX_PROFILES, type LossCandidate, type SaleForTax, type TaxProfile } from "@/lib/tax";
import Link from "next/link";
import { money, moneySigned, tone } from "@/lib/format";
import Select from "./Select";

/**
 * Impuesto a las Ganancias estimado sobre lo vendido en un año. Es una estimación para hablar
 * con el contador: lo dice la tarjeta y lo repite cada clase con su nota.
 */
export default function TaxCard({ portfolioId, sales, year, initialProfile, currency, income, candidates = [] }: {
  portfolioId: string; sales: SaleForTax[]; year: number; initialProfile: TaxProfile; currency: string; income: number;
  /** Posiciones abiertas con pérdida (para sugerir compensar), solo del año en curso. */
  candidates?: LossCandidate[];
}) {
  const [profile, setProfile] = useState<TaxProfile>(initialProfile);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [showNotes, setShowNotes] = useState(false);
  const e = useMemo(() => estimateTax(sales, year, profile, income), [sales, year, profile, income]);
  const thisYear = year === new Date().getFullYear();
  const ideas = useMemo(() => (thisYear ? harvestIdeas(e, candidates) : []), [e, candidates, thisYear]);

  const change = (p: string) => {
    const next = p as TaxProfile;
    setProfile(next);
    setError(null);
    start(async () => {
      const r = await setTaxProfile(portfolioId, next);
      if (r?.error) setError(r.error);
    });
  };

  return (
    <section className="card stack" aria-label="Impuestos estimados">
      <div className="row" style={{ alignItems: "flex-start", gap: 16 }}>
        <div className="stack-sm" style={{ gap: 2 }}>
          <h2 className="h2" style={{ margin: 0 }}>Impuestos estimados {year}</h2>
          <span className="xs muted">Cuánto podrías pagar de Impuesto a las Ganancias por lo que vendiste en el año. Es una estimación para charlar con tu contador, no una liquidación.</span>
        </div>
      </div>
      <div className="stack-sm">
        <label htmlFor="perfil-fiscal" className="xs muted">Quién es el titular de la cuenta</label>
        <Select id="perfil-fiscal" value={profile} onChange={change} disabled={pending}
          options={TAX_PROFILES.map((p) => ({ value: p, label: TAX_PROFILE_LABEL[p] }))} />
        {error && <span className="xs" style={{ color: "var(--neg)" }}>{error}</span>}
      </div>

      {profile === "none" && <p className="small muted" style={{ margin: 0 }}>Sin cálculo de impuestos para esta cartera.</p>}
      {profile === "empresa" && (
        <p className="small muted" style={{ margin: 0 }}>
          Las sociedades tributan Ganancias sobre su resultado contable total (escala del 25 % al 35 %), no por operación: el cálculo cedular de personas humanas no aplica. Lo realizado sirve igual para el balance; descargalo en Excel.
        </p>
      )}
      {profile === "persona_ar" && (
        <>
          {!e.lines.length && <p className="small muted" style={{ margin: 0 }}>No hay ventas con resultado en {year}.</p>}
          {e.lines.length > 0 && (
            <>
              <div className="stack-sm" style={{ gap: 2 }}>
                <span className="xs muted" style={{ letterSpacing: ".04em", textTransform: "uppercase" }}>Impuesto estimado</span>
                <span className="big" style={{ fontSize: 30 }}>{money(e.total, currency)}</span>
                <span className="xs muted">{e.total > 0 ? "15 % sobre la ganancia neta de lo que está gravado." : "Lo vendido con ganancia está exento o lo compensan pérdidas."}</span>
              </div>
              {/* Celular: una línea por clase */}
              <div className="stack-sm phone-only" style={{ gap: 0, flexDirection: "column" }}>
                {e.lines.map((l) => (
                  <div key={l.cls} className="kv" style={{ alignItems: "flex-start" }}>
                    <span className="stack-sm" style={{ gap: 1, minWidth: 0 }}>
                      <span>{l.rule.label}</span>
                      <span className="xs muted ellipsis">{l.symbols.join(", ")}</span>
                      <span className="xs muted">{l.rule.status === "gravado" ? `Gravado ${Math.round((l.rule.rate ?? 0) * 100)} %` : l.rule.status === "exento" ? "Exento" : "Consultar"}</span>
                    </span>
                    <span className="stack-sm" style={{ gap: 1, alignItems: "flex-end", flex: "none" }}>
                      <span className={`strong ${tone(l.net)}`}>{moneySigned(l.net, currency)}</span>
                      <span className="xs muted">{l.tax != null ? `impuesto ${money(l.tax, currency)}` : "—"}</span>
                    </span>
                  </div>
                ))}
              </div>
              {/* Compu: tabla */}
              <div className="table-wrap pos-table">
                <table className="table" style={{ fontSize: 13 }}>
                  <thead><tr><th>Clase</th><th>Ganancias</th><th>Pérdidas</th><th>Neto</th><th>Trato</th><th>Impuesto</th></tr></thead>
                  <tbody>
                    {e.lines.map((l) => (
                      <tr key={l.cls}>
                        <td><span className="stack-sm" style={{ gap: 1 }}><span>{l.rule.label}</span><span className="xs muted ellipsis" style={{ maxWidth: 240 }}>{l.symbols.join(", ")}</span></span></td>
                        <td className="pos">{l.gains ? moneySigned(l.gains, currency) : "—"}</td>
                        <td className="neg">{l.losses ? moneySigned(l.losses, currency) : "—"}</td>
                        <td className={`strong ${tone(l.net)}`}>{moneySigned(l.net, currency)}</td>
                        <td>{l.rule.status === "gravado" ? `${Math.round((l.rule.rate ?? 0) * 100)} %` : l.rule.status === "exento" ? <span className="pos">Exento</span> : <span style={{ color: "var(--warn-text)" }}>Consultar</span>}</td>
                        <td className="strong">{l.tax != null ? money(l.tax, currency) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {e.carryover.map((c) => (
                <p key={c.source} className="xs" style={{ margin: 0, color: "var(--warn-text)" }}>
                  Las ventas gravadas de fuente {c.source} cerraron el año con pérdida neta de {money(-c.amount, currency)}: es un quebranto que se puede descontar de ganancias de la misma fuente en los próximos 5 años.
                </p>
              ))}
              {e.unknown > 0 && <p className="xs muted" style={{ margin: 0 }}>{e.unknown} {e.unknown === 1 ? "venta no entra" : "ventas no entran"} en el cálculo porque no se conoce su resultado (sin costo o sin cantidades).</p>}
              {e.income !== 0 && <p className="xs muted" style={{ margin: 0 }}>Aparte, en {year} cobraste {moneySigned(e.income, currency)} de dividendos e intereses: los del exterior van a la escala general (hasta 35 %), los dividendos argentinos pagan 7 % y los intereses de bonos están exentos.</p>}
              {ideas.length > 0 && (
                <div className="stack-sm" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
                  <span className="small strong">Para compensar antes de fin de año</span>
                  <span className="xs muted">Tenés posiciones abiertas con pérdida que, si las vendieras en {year}, descontarían de la ganancia gravada. Es solo un dato: vender o no es una decisión de inversión, no fiscal.</span>
                  {ideas.map((i) => (
                    <Link key={i.symbol} href={`/carteras/${portfolioId}/posiciones?ver=${encodeURIComponent(i.symbol)}`} className="kv tap" style={{ textDecoration: "none", color: "inherit" }}>
                      <span><b>{i.symbol}</b> <span className="xs neg">{moneySigned(i.pnl, currency)} hoy</span></span>
                      <span className="small">compensa {money(i.offsets, currency)} · <span className="pos strong">ahorra ≈ {money(i.saves, currency)}</span></span>
                    </Link>
                  ))}
                </div>
              )}
              <button type="button" className="small" style={{ all: "unset", cursor: "pointer", color: "var(--accent)", alignSelf: "flex-start" }} onClick={() => setShowNotes(!showNotes)} aria-expanded={showNotes}>
                {showNotes ? "Ocultar" : "Ver"} cómo tributa cada clase
              </button>
              {showNotes && (
                <ul className="xs muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.5 }}>
                  {e.lines.map((l) => <li key={l.cls}><b>{l.rule.label}:</b> {l.rule.note}</li>)}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
