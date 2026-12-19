import type { Metadata } from "next";
import { Geist, Lora } from "next/font/google";
import { SiteHeader } from "@/components/layout/site-header";
import { LanguageDirection } from "@/components/layout/language";
import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const lora = Lora({ variable: "--font-lora", subsets: ["latin"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "CareDoc AI | Discharge document workspace",
  description: "Explore fictional discharge notes with evidence-linked summaries and document questions.",
  icons: { icon: "/caredoc.svg" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return <html lang="en" className={`${geist.variable} ${lora.variable}`}><body><LanguageDirection /><a href="#main" className="sr-only focus:not-sr-only">Skip to content</a><SiteHeader />{children}</body></html>;
}
