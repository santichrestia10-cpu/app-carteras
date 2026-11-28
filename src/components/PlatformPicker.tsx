"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setPlatform } from "@/app/actions";
import { PLATFORM_NAMES } from "@/lib/platformGuides";
import Select from "@/components/Select";

/** Selector de plataforma de la guía de carga: al cambiarla se guarda en la cartera. */
export default function PlatformPicker({ portfolioId, platform, known }: { portfolioId: string; platform: string; known: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const options = platform && !PLATFORM_NAMES.includes(platform) ? [platform, ...PLATFORM_NAMES] : PLATFORM_NAMES;
  return (
    <Select aria-label="Plataforma" className="guide-select" wrapClassName="guide-wrap" disabled={pending} value={platform}
      style={known || platform ? undefined : { borderColor: "var(--accent)", color: "var(--accent)" }}
      onChange={(v) => start(async () => { await setPlatform(portfolioId, v); router.refresh(); })}
      options={[{ value: "", label: "Elegir plataforma…" }, ...options.map((p) => ({ value: p, label: p }))]} />
  );
}
