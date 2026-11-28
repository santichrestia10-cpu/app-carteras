"use client";
import { useRouter } from "next/navigation";
import Select from "@/components/Select";

/**
 * Elegir de qué cartera generar el resumen cuando hay muchas: un desplegable en vez de un botón por
 * cartera, para que la tarjeta del resumen no crezca con cada cartera que se agrega.
 */
export default function SummaryPicker({ options }: { options: { id: string; name: string }[] }) {
  const router = useRouter();
  return (
    <Select aria-label="Resumen de una cartera" className="ai-select" wrapClassName="ai-pick" value=""
      onChange={(id) => { if (id) router.push(`/resumen?de=${id}`); }}
      options={[{ value: "", label: "O elegí una cartera…" }, ...options.map((o) => ({ value: o.id, label: o.name }))]} />
  );
}
