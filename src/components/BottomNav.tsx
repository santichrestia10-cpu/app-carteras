"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { APP_NAME } from "@/lib/brand";
import { Back, Bell, Check, Grid, ListIcon, Swap, Trend, Upload } from "./icons";

export default function BottomNav({ id }: { id: string }) {
  const path = usePathname();
  const base = `/carteras/${id}`;
  const items = [
    { href: base, label: "Resumen", icon: <Grid /> },
    { href: `${base}/posiciones`, label: "Posiciones", icon: <ListIcon /> },
    // En el celular se llega desde Posiciones (la barra de abajo tiene lugar para cinco).
    { href: `${base}/cerradas`, label: "Mis ganancias", icon: <Check />, deskOnly: true },
    { href: `${base}/evolucion`, label: "Evolución", icon: <Trend /> },
    { href: `${base}/movimientos`, label: "Movimientos", icon: <Swap /> },
    { href: `${base}/alertas`, label: "Alertas", icon: <Bell /> },
  ];
  if (path.endsWith("/cargar") || path.endsWith("/ajustes")) return null;
  return (
    <nav className="bottom-nav" aria-label="Secciones de la cartera">
      {/* Solo en pantallas anchas, donde la navegación pasa a ser una barra lateral. */}
      <Link href="/" className="nav-brand desk-only" aria-label={`${APP_NAME}: ir al inicio`}>
        <svg viewBox="0 0 512 512" width="30" height="30" aria-hidden="true"><rect width="512" height="512" rx="112" style={{ fill: "var(--logo-bg)" }} /><path d="M104 344 L216 232 L296 296 L408 168" fill="none" stroke="#fff" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" /><path d="M320 168 H408 V256" fill="none" stroke="#fff" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span>{APP_NAME}</span>
      </Link>
      <Link href="/" className="nav-back desk-only"><Back size={16} />Mis carteras</Link>
      <span className="nav-label desk-only">Esta cartera</span>
      {items.map((i) => (
        <Link key={i.href} href={i.href} className={i.deskOnly ? "desk-only" : undefined} aria-current={path === i.href ? "page" : undefined}>{i.icon}{i.label}</Link>
      ))}
      <span className="nav-sep desk-only" aria-hidden="true" />
      <Link href={`${base}/cargar`} className="desk-only"><Upload size={20} />Cargar documentos</Link>
    </nav>
  );
}
