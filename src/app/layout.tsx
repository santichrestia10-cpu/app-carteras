import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PrivacyMask } from "@/components/Privacy";
import { SplashOverlay } from "@/components/EntryLoading";

export const metadata: Metadata = {
  title: { default: "Carteras", template: "%s · Carteras" },
  description: "Todas tus carteras de inversión, de cualquier broker, en una sola vista.",
  appleWebApp: { capable: true, title: "Carteras", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#f4f5f7",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <head>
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
