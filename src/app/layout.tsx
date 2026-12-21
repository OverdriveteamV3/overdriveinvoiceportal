import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { AppInitSync } from "@/components/AppInitSync";
import { CURSOR_PICKER_SCRIPT } from "@/components/cursor-picker-script";
import CookieNotice from "@/components/home/CookieNotice";
import DevPreviewBar from "@/components/home/DevPreviewBar";
import SupportChat from "@/components/home/SupportChat";
import { getLocale } from "@/lib/get-locale";
import { isDevSitePreview } from "@/lib/site-preview";
import { isSiteMaintenanceOn } from "@/lib/site-security";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Over Drive OS — Invoice & Quote System",
  description: "Corporate invoice and quote dashboard for Over Drive OS",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [locale, devPreview, maintenance] = await Promise.all([
    getLocale(),
    isDevSitePreview(),
    isSiteMaintenanceOn(),
  ]);
  const preview = devPreview && maintenance;
  return (
    <html
      lang={locale}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {process.env.NODE_ENV !== "production" ? (
          <Script
            id="cursor-picker-hydration"
            strategy="beforeInteractive"
            dangerouslySetInnerHTML={{ __html: CURSOR_PICKER_SCRIPT }}
          />
        ) : null}
        <AppInitSync />
        {preview ? <DevPreviewBar /> : null}
        {children}
        <CookieNotice locale={locale} />
        <SupportChat locale={locale} />
      </body>
    </html>
  );
}
