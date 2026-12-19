import type { Metadata, Viewport } from "next";
import { Quicksand, Instrument_Sans } from "next/font/google";
import "./globals.css";

// Charte Akilai v2.0 : Quicksand pour les titres (600), sous-titres et
// chiffres clés (500) ; Instrument Sans (400, 500) pour tout le reste.
const quicksand = Quicksand({
  variable: "--font-quicksand",
  subsets: ["latin"],
  weight: ["500", "600"],
  display: "swap",
});

const instrumentSans = Instrument_Sans({
  variable: "--font-instrument-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "AkilAI Sénégal",
  description: "L'assistant IA multi-canal qui répond à vos clients, pour les entreprises de toutes tailles, agences et indépendants.",
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  viewportFit: "cover",
  // Le clavier du téléphone réduit la zone visible (100dvh) : les zones de
  // saisie collées en bas restent au-dessus du clavier.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className={`${quicksand.variable} ${instrumentSans.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
