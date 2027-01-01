import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "KasStok - Operasional Kas Harian, Gudang & Pengadaan AI UMKM",
  description:
    "Platform manajemen buku kas harian, inventori gudang, dan agen AI pengadaan stok aman kas berbasis Human-in-the-Loop untuk UMKM ritel omnichannel Indonesia.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen bg-[#F4F7FB] font-sans text-[#0F172A] antialiased selection:bg-[#1D4ED8]/15 selection:text-[#0F172A]">
        {children}
      </body>
    </html>
  );
}
