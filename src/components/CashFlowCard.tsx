"use client";
import { useState } from "react";
import { compare, type CashFlow, type FlowMonth } from "@/lib/cashflow";
import { money, pct } from "@/lib/format";

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const short = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1]}${k.endsWith("-01") ? `'${k.slice(2, 4)}` : ""}`;
const long = (k: string) => new Date(`${k}-15T12:00:00Z`).toLocaleDateString("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Entradas y salidas de una cuenta (billetera o banco) mes a mes, con el último mes comparado
 * contra el anterior y contra el promedio. Se puede ver en la moneda de la cartera o en la de la cuenta.
 */
export default function CashFlowCard({ flow, currency }: { flow: CashFlow; currency: string }) {
  const [orig, setOrig] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const useOrig = orig && !!flow.origCurrency;
  const cur = useOrig ? flow.origCurrency! : currency;
  const inn = (m: FlowMonth) => (useOrig ? m.inflowOrig ?? 0 : m.inflow);
  const out = (m: FlowMonth) => (useOrig ? m.outflowOrig ?? 0 : m.outflow);
  const months = flow.months.slice(-12);
  if (!months.length) return null;
  const last = months.at(-1)!;
  const shown = months.find((m) => m.month === sel) ?? last;
  const cmpOut = compare(flow.months, out);
  const max = Math.max(...months.map((m) => Math.max(inn(m), out(m))), 1);
  const H = 120;

  return (
    <section className="card stack flow">
      <div className="row" style={{ alignItems: "center", gap: 10 }}>
        <div className="stack-sm" style={{ gap: 2, minWidth: 0 }}>
          <h2 className="h2">Flujo de la cuenta</h2>
          <span className="xs muted">Lo que entró y salió cada mes</span>
        </div>
        {flow.origCurrency && flow.origCurrency !== currency && (
          <div className="chips" role="group" aria-label="Moneda" style={{ flex: "none" }}>
            <button type="button" className="chip" aria-pressed={!useOrig} onClick={() => setOrig(false)}>{currency}</button>
            <button type="button" className="chip" aria-pressed={useOrig} onClick={() => setOrig(true)}>{flow.origCurrency}</button>
          </div>
        )}
      </div>

      <div className="flow-figs">
        <div><span className="xs muted">Entradas · {cap(long(shown.month))}</span><b className="num pos">{money(inn(shown), cur)}</b></div>
        <div><span className="xs muted">Salidas</span><b className="num neg">{money(out(shown), cur)}</b></div>
        <div><span className="xs muted">Neto</span><b className="num">{money(inn(shown) - out(shown), cur)}</b></div>
      </div>

      <div className="flow-chart" role="img" aria-label={`Entradas y salidas de los últimos ${months.length} meses`}>
        {months.map((m) => (
          <button type="button" key={m.month} className="flow-col" aria-pressed={m.month === shown.month} onClick={() => setSel(m.month === sel ? null : m.month)}
            title={`${long(m.month)}: entró ${money(inn(m), cur)}, salió ${money(out(m), cur)}${m.undetailed ? " (incluye movimientos no detallados)" : ""}`}>
            <span className="flow-bars" style={{ height: H }}>
              <i className="in" style={{ height: `${(inn(m) / max) * 100}%` }} />
              <i className="out" style={{ height: `${(out(m) / max) * 100}%` }} />
            </span>
            <span className="xs muted" style={{ whiteSpace: "nowrap" }}>{short(m.month)}{m.undetailed ? "*" : ""}</span>
          </button>
        ))}
      </div>
      <div className="flow-legend xs muted">
        <span><i className="in" />Entradas</span><span><i className="out" />Salidas</span>
      </div>

      {cmpOut && !sel && (
        <div className="stack-sm small" style={{ gap: 6, borderTop: "1px solid var(--line-soft)", paddingTop: 12 }}>
          {cmpOut.vsPrev != null && (
            <div className="row"><span className="muted">Salidas contra el mes anterior</span><b className={`num ${cmpOut.vsPrev > 0 ? "neg" : "pos"}`}>{pct(cmpOut.vsPrev)}</b></div>
          )}
          {cmpOut.vsAvg != null && (
            <div className="row"><span className="muted">Contra el promedio de {cmpOut.avgMonths} meses ({money(cmpOut.avg!, cur)})</span><b className={`num ${cmpOut.vsAvg > 0 ? "neg" : "pos"}`}>{pct(cmpOut.vsAvg)}</b></div>
          )}
        </div>
      )}

      <p className="xs muted" style={{ margin: 0, lineHeight: 1.5 }}>
        Salidas incluye pagos, transferencias (también a cuentas propias) y pases a otras inversiones: no distingue en qué se gastó.
        {months.some((m) => m.undetailed) ? " * Ese mes incluye movimientos que el reporte no detalla (se completaron con el saldo), así que no es del todo comparable." : ""}
        {!useOrig && flow.origCurrency && flow.origCurrency !== currency ? ` Cada movimiento se pasó a ${currency} con el dólar del día.` : ""}
      </p>
    </section>
  );
}
