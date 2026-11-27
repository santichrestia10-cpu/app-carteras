import type { AssetType } from "@/lib/model";

const BY_TYPE: Record<AssetType, string> = {
  stock: "var(--c1)", cash: "var(--c2)", preferred: "var(--c3)", crypto: "var(--c4)",
  etf: "var(--c5)", bond: "var(--c6)", fund: "var(--c7)", option: "var(--c8)", other: "var(--c8)",
};
export const colorFor = (t: AssetType) => BY_TYPE[t] ?? "var(--c8)";
export const PALETTE = ["var(--c1)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)", "var(--c7)", "var(--c2)", "var(--c8)"];
