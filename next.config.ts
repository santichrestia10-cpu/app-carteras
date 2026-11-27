import type { NextConfig } from "next";

// Todas las pantallas dependen del usuario logueado: se renderizan siempre en
// el servidor, sin caché de páginas.
const nextConfig: NextConfig = {
  cacheComponents: false,
  serverExternalPackages: ["exceljs"],
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
};

export default nextConfig;
