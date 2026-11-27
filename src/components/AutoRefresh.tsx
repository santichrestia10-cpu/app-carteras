"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Vuelve a pedir la pantalla al servidor después de unos segundos. */
export default function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setTimeout(() => router.refresh(), seconds * 1000);
    return () => clearTimeout(t);
  }, [router, seconds]);
  return null;
}
