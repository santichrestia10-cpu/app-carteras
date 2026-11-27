"use client";
import { useTransition } from "react";
import { deletePortfolio } from "@/app/actions";

export default function DeletePortfolio({ id, name }: { id: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn block" style={{ color: "var(--neg)", marginTop: 24 }} disabled={pending}
      onClick={() => { if (window.confirm(`¿Borrar la cartera “${name}” con todos sus documentos y movimientos? No se puede deshacer.`)) start(() => deletePortfolio(id)); }}>
      {pending ? "Borrando…" : "Borrar cartera"}
    </button>
  );
}
