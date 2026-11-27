"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Grid, ListIcon, Swap, Trend } from "./icons";

export default function BottomNav({ id }: { id: string }) {
  const path = usePathname();
  const base = `/carteras/${id}`;
  const items = [
    { href: base, label: "Resumen", icon: <Grid /> },
    { href: `${base}/posiciones`, label: "Posiciones", icon: <ListIcon /> },
    { href: `${base}/evolucion`, label: "Evolución", icon: <Trend /> },
    { href: `${base}/movimientos`, label: "Movimientos", icon: <Swap /> },
    { href: `${base}/alertas`, label: "Alertas", icon: <Bell /> },
  ];
  if (path.endsWith("/cargar") || path.endsWith("/ajustes")) return null;
  return (
    <nav className="bottom-nav" aria-label="Secciones de la cartera">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={path === i.href ? "page" : undefined}>{i.icon}{i.label}</Link>
      ))}
    </nav>
  );
}
