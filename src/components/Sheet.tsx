"use client";
import { useEffect, useRef, useState } from "react";
import { Close } from "./icons";

/**
 * Tarjeta que al tocarla abre un panel desde abajo con el detalle del número.
 * `card` es lo que se ve en la página; `children`, el contenido del panel.
 */
export default function Sheet({ card, title, children, className = "card stack-sm", style }: {
  card: React.ReactNode; title: string; children: React.ReactNode; className?: string; style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog"
        style={{ textAlign: "left", font: "inherit", color: "inherit", cursor: "pointer", width: "100%", padding: 14, gap: 4, ...style }}>
        {card}
      </button>
      <dialog ref={ref} className="sheet" onClose={() => setOpen(false)} onClick={(e) => { if (e.target === ref.current) setOpen(false); }} aria-label={title}>
        <div className="sheet-body">
          <div className="row" style={{ alignItems: "center", marginBottom: 8 }}>
            <h2 className="h2">{title}</h2>
            <button type="button" className="icon-btn ghost" aria-label="Cerrar" onClick={() => setOpen(false)} style={{ marginLeft: 0, marginRight: -10 }}><Close /></button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
