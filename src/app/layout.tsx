import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PrivacyMask } from "@/components/Privacy";
import { SplashOverlay } from "@/components/EntryLoading";
import { THEME_BG, THEME_SCRIPT } from "@/lib/theme";

export const metadata: Metadata = {
  title: { default: "Carteras", template: "%s · Carteras" },
  description: "Todas tus carteras de inversión, de cualquier broker, en una sola vista.",
  appleWebApp: { capable: true, title: "Carteras", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  // Oscuro, salvo que el dispositivo esté en claro; si la persona fijó un tema, el script de <head> lo corrige.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_BG.light },
    { color: THEME_BG.dark },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // La página sale oscura del servidor; el script de abajo la pasa a clara antes de que React arranque
    // si el dispositivo está en claro o la persona lo eligió: por eso suppressHydrationWarning.
    <html lang="es" data-theme="dark" suppressHydrationWarning>
      <head>
        {/* Modo claro u oscuro antes del primer pintado (ver src/lib/theme.ts) */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500;600&display=swap" rel="stylesheet" />
      </head>
      <body>
        <SplashOverlay />
        <div className="app">{children}</div>
        <PrivacyMask />
      </body>
    </html>
  );
}
