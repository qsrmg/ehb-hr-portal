import type { Metadata } from "next";
import { Geist, Geist_Mono, Manrope } from "next/font/google";
import { AuthProvider } from "@/lib/auth";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Landing, sign-in, dashboard and top navigation (EHB HR Portal design)
const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "EHB HRMS",
  description: "EHB Technologies HR self-service portal",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${manrope.variable} h-full antialiased`}
      // Tells Next.js's router the smooth scroll (globals.css, for the landing page's in-page anchor links)
      // is intentional, so it accounts for it during client-side route transitions instead of flagging it.
      data-scroll-behavior="smooth"
      // The script below adds the "js" class before React hydrates.
      suppressHydrationWarning
    >
      <head>
        {/* Scroll reveals only hide content when JavaScript runs, so nothing stays invisible without it. */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body className="min-h-full flex flex-col font-sans">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
