"use client";
import { useEffect, useState } from "react";
import { APP_NAME, SLOGAN } from "@/lib/brand";
import Skeleton from "./Skeleton";

/** Ya se mostró la portada en esta visita: las siguientes esperas usan el esqueleto. */
let entered = false;

/**
 * Lo que se ve mientras carga una pantalla. Al entrar a la app: la portada, con
 * el logo que se dibuja y el lema. Después, al moverse entre pantallas: el
 * esqueleto de siempre, para no repetir la portada en cada toque.
 */
export default function EntryLoading({ blocks }: { blocks?: number[] }) {
  const [first] = useState(() => !entered);
  useEffect(() => { entered = true; }, []);
  return first ? <Splash /> : <Skeleton blocks={blocks} />;
}

export function Splash({ decorative = false }: { decorative?: boolean }) {
  // La que tapa la pantalla es solo visual; la que reemplaza a la página avisa que está cargando.
  const Tag = decorative ? "div" : "main";
  return (
    <Tag className="splash" {...(decorative ? {} : { role: "status", "aria-label": `Cargando ${APP_NAME}` })}>
      <svg className="splash-logo" viewBox="0 0 512 512" width="92" height="92" aria-hidden="true">
        <rect width="512" height="512" rx="112" style={{ fill: "var(--logo-bg)" }} />
        <path className="splash-line" pathLength={1} d="M104 344 L216 232 L296 296 L408 168" fill="none" stroke="#fff" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
        <path className="splash-arrow" pathLength={1} d="M320 168 H408 V256" fill="none" stroke="#fff" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="splash-name">{APP_NAME}</span>
      <span className="splash-slogan">{SLOGAN}</span>
      <span className="splash-bar" aria-hidden="true"><span /></span>
    </Tag>
  );
}

/**
 * Portada que tapa la pantalla al abrir la app y se va sola cuando el logo terminó de
 * dibujarse, aunque los datos hayan llegado antes. Los tiempos van por CSS, así que
 * corre desde el primer instante sin esperar a que cargue el código de la página.
 */
export function SplashOverlay() {
  useEffect(() => { entered = true; }, []);
  return <div className="splash-overlay" aria-hidden="true"><Splash decorative /></div>;
}
