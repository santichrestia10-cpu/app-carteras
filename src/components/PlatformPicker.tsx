"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setPlatform } from "@/app/actions";
import { PLATFORM_NAMES } from "@/lib/platformGuides";

/** Selector de plataforma de la guía de carga: al cambiarla se guarda en la cartera. */
export default function PlatformPicker({ portfolioId, platform, known }: { portfolioId: string; platform: string; known: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const options = platform && !PLATFORM_NAMES.includes(platform) ? [platform, ...PLATFORM_NAMES] : PLATFORM_NAMES;
  return (
    <select aria-label="Plataforma" className="select guide-select" disabled={pending} value={platform}
      style={known || platform ? undefined : { borderColor: "var(--accent)", color: "var(--accent)" }}
      onChange={(e) => start(async () => { await setPlatform(portfolioId, e.target.value); router.refresh(); })}>
      <option value="">Elegir plataforma…</option>
      {options.map((p) => <option key={p} value={p}>{p}</option>)}
    </select>
  );
}
