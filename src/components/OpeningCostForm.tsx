"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setOpeningCost } from "@/app/actions";

/** Carga a mano lo que se pagó por una tenencia anterior al historial. */
export default function OpeningCostForm({ portfolioId, symbol, defaultDate, maxDate, defaultQuantity, currency }: {
  portfolioId: string; symbol: string; defaultDate: string; maxDate: string; defaultQuantity: number | null; currency: string;
}) {
  const router = useRouter();
  const [date, setDate] = useState(defaultDate);
  const [quantity, setQuantity] = useState(defaultQuantity ? String(defaultQuantity) : "");
  const [cost, setCost] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const q = Number(quantity.replace(",", ".")), c = Number(cost.replace(/\./g, "").replace(",", "."));
    if (!(q > 0)) return setError("Indicá la cantidad que tenías.");
    if (!(c >= 0)) return setError("Indicá cuánto pagaste en total.");
    if (date > maxDate) return setError("La compra tiene que ser anterior a la venta.");
    start(async () => {
      const r = await setOpeningCost(portfolioId, { symbol, date, quantity: q, cost: c });
      if (r?.error) setError(r.error); else router.refresh();
    });
  };
  return (
    <form onSubmit={submit} className="stack-sm" aria-label={`Costo de compra de ${symbol}`}>
      <div className="grid3" style={{ gap: 8 }}>
        <label className="stack-sm" style={{ gap: 2 }}><span className="xs muted">Comprado el</span><input className="input" type="date" value={date} max={maxDate} onChange={(e) => setDate(e.target.value)} required /></label>
        <label className="stack-sm" style={{ gap: 2 }}><span className="xs muted">Cantidad</span><input className="input" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required /></label>
        <label className="stack-sm" style={{ gap: 2 }}><span className="xs muted">Pagado en total ({currency})</span><input className="input" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0" required /></label>
      </div>
      {error && <span className="xs" style={{ color: "var(--neg)" }}>{error}</span>}
      <button type="submit" className="btn" style={{ height: 40, alignSelf: "flex-start" }} disabled={pending}>{pending ? "Guardando…" : "Guardar costo"}</button>
    </form>
  );
}
