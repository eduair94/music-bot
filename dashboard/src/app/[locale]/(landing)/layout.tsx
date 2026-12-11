/**
 * Landing Page Layout: the public site printed on the same bill as the panel
 * (.fest), with the old studio tokens re-pointed at the stock (.site, globals.css).
 * Tailwind-only marketing pages; globals.css imported in root layout.
 * Header, footer, and the main landmark live here so every page shares them.
 */

import Footer from "@/components/landing/Footer";
import Header from "@/components/landing/Header";
import type { Locale } from "@/i18n/locales";
import { pickMessages } from "@/i18n/pick";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";

/**
 * Copy read by the landing's CLIENT components. Server components render their text
 * into the HTML, so only these subtrees are serialized into the page (keeps the RSC
 * payload, and with it the LCP, small). Keep client-read strings under `*.client`.
 */
const CLIENT_NAMESPACES = ["common", "notFound", "assistant", "feedback", "landing.client", "commandsData.client", "alternatives.client", "legal.client"] as const;

export default async function LandingLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations("common");
  const messages = pickMessages(await getMessages(), CLIENT_NAMESPACES);

  return (
    <NextIntlClientProvider messages={messages}>
      <div className="fest site">
        <a href="#main" className="skip-link">
          {t("skipToContent")}
        </a>
        <Header />
        <main id="main" className="min-h-screen">
          {children}
        </main>
        <Footer />
      </div>
    </NextIntlClientProvider>
  );
}
