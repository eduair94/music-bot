import { LOCALE_INFO } from "@/i18n/locales";
import { localeFromAcceptLanguage } from "@/lib/activity/locale";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { anybody, publicSans } from "../fonts/bill";
// Every utility (the site's CSS skips components/games and app/activity).
import "../dashboard.css";

/**
 * The games Activity's own document: Discord shows it in an iframe, so it has
 * none of the site's chrome, analytics, consent banner, assistant or locale
 * redirect, and is never indexed.
 */
export const metadata: Metadata = {
  title: "Bypass games",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#f2ede4",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function ActivityLayout({ children }: { children: React.ReactNode }) {
  const locale = localeFromAcceptLanguage((await headers()).get("accept-language"));
  return (
    <html lang={locale} dir={LOCALE_INFO[locale].dir} className={`${anybody.variable} ${publicSans.variable}`}>
      <body>{children}</body>
    </html>
  );
}
