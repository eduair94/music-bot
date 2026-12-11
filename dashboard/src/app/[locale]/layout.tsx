import Analytics from "@/components/analytics/Analytics";
import AssistantBubble from "@/components/assistant/AssistantBubble";
import { LOCALE_COOKIE, LOCALE_INFO, LOCALES } from "@/i18n/locales";
import { pickMessages } from "@/i18n/pick";
import { routing } from "@/i18n/routing";
import { pageAlternates } from "@/i18n/seo";
import { ANALYTICS_ENABLED } from "@/lib/analytics/config";
import { SITE_NAME } from "@/lib/site";
import { sentryLoaderUrl, sentryOnLoadScript } from "@/lib/sentry";
import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import localFont from "next/font/local";
import { notFound } from "next/navigation";

// Self-hosted, slimmed copies of Bricolage Grotesque, Instrument Sans and JetBrains Mono
// (scripts/slim-fonts.py: Latin-1 subset, only the weights and features the site uses).
// All three use `optional`: the preloaded file is used when it arrives within the block
// period, otherwise the metric-matched fallback stays for this visit and the real font is
// cached for the next one. That removes every font-swap layout shift (headline reflow
// pushing the page, pill rows re-wrapping).
const bricolage = localFont({
  src: "../fonts/bricolage-grotesque.woff2",
  weight: "600 700",
  display: "optional",
  variable: "--font-bricolage",
  fallback: ["Georgia", "serif"],
});

const instrument = localFont({
  src: "../fonts/instrument-sans.woff2",
  weight: "400 700",
  display: "optional",
  variable: "--font-instrument",
  fallback: ["ui-sans-serif", "sans-serif"],
});

// Mono is only used for small labels: not preloaded, so its file doesn't compete with the CSS
// and the headline fonts for bandwidth before the first paint.
const jetbrains = localFont({
  src: "../fonts/jetbrains-mono.woff2",
  weight: "400 700",
  display: "optional",
  preload: false,
  variable: "--font-jetbrains",
  adjustFontFallback: false,
  fallback: ["ui-monospace", "monospace"],
});

// Search Console / Bing Webmaster ownership tags, inlined at build time; omitted when unset.
const GSC_VERIFICATION = process.env.NEXT_PUBLIC_GSC_VERIFICATION || "";
const BING_VERIFICATION = process.env.NEXT_PUBLIC_BING_VERIFICATION || "";
const verification: Metadata["verification"] =
  GSC_VERIFICATION || BING_VERIFICATION
    ? {
        ...(GSC_VERIFICATION ? { google: GSC_VERIFICATION } : {}),
        ...(BING_VERIFICATION ? { other: { "msvalidate.01": BING_VERIFICATION } } : {}),
      }
    : undefined;

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

/**
 * Prerender English at build time; the other languages render on their first
 * request and are then served from Next's cache like any static page (and from
 * Cloudflare's edge). Prerendering all ten multiplied the build by ten, and on the
 * production box that build ran out of memory next to the running bots.
 */
export function generateStaticParams() {
  return [{ locale: routing.defaultLocale }];
}

export async function generateMetadata({ params }: Omit<Props, "children">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta" });
  const title = `${SITE_NAME} — ${t("tagline")}`;
  const description = t("description");
  return {
    title: { default: title, template: `%s · ${SITE_NAME}` },
    description,
    // Pages without their own `alternates` fall back to the home page's.
    alternates: pageAlternates(locale, "/"),
    openGraph: {
      title,
      description,
      type: "website",
      url: "/",
      siteName: SITE_NAME,
      locale: LOCALE_INFO[locale].og,
      alternateLocale: routing.locales.filter((l) => l !== locale).map((l) => LOCALE_INFO[l].og),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
    ...(verification ? { verification } : {}),
  };
}

/**
 * English pages (no prefix) send a visitor to their own language once: the
 * NEXT_LOCALE cookie (set by the language picker) wins, then the browser's
 * languages in order of preference; English or an unsupported language stays.
 * Done in the browser, not the middleware, so every URL keeps one cacheable
 * HTML and crawlers (English) see the English page. Mirrors localeForLanguage().
 */
/** Sentry's lazy loader (lib/sentry.ts): a small async stub; the SDK downloads only when an error happens. */
const SENTRY_LOADER = process.env.NODE_ENV === "production" ? sentryLoaderUrl() : null;
const SENTRY_ON_LOAD = sentryOnLoadScript("production");

const REDIRECT_SCRIPT = `(function(){try{var L=${JSON.stringify(LOCALES)},c=document.cookie.match(/(?:^|; )${LOCALE_COOKIE}=([^;]+)/),w=c?decodeURIComponent(c[1]):null;if(!w){var n=navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language||""];for(var i=0;i<n.length&&!w;i++){var t=(n[i]||"").toLowerCase(),b=t.split("-")[0];if(b==="en"){w="en";break}if(b==="pt")w="pt-BR";else if(b==="zh"){if(/^zh(-cn|-hans|-sg)?(-|$)/.test(t))w="zh-CN"}else for(var j=0;j<L.length;j++)if(L[j].toLowerCase()===b)w=L[j]}}if(w&&w!=="en"&&L.indexOf(w)>-1){var p=location.pathname;location.replace("/"+w+(p==="/"?"":p)+location.search+location.hash)}}catch(e){}})();`;

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  // Client copy every page needs: the 404 page (Next renders it in a separate pass
  // where setRequestLocale no longer applies) and the site assistant bubble.
  const messages = pickMessages(await getMessages({ locale }), ["common", "notFound", "assistant"]);

  return (
    <html
      lang={locale}
      dir={LOCALE_INFO[locale].dir}
      className={`${bricolage.variable} ${instrument.variable} ${jetbrains.variable}`}
    >
      <body>
        {locale === routing.defaultLocale ? <script dangerouslySetInnerHTML={{ __html: REDIRECT_SCRIPT }} /> : null}
        {SENTRY_LOADER ? (
          <>
            <script dangerouslySetInnerHTML={{ __html: SENTRY_ON_LOAD }} />
            <script async src={SENTRY_LOADER} crossOrigin="anonymous" />
          </>
        ) : null}
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
          {/* GA4 + Clarity + consent; absent from the page when neither id is configured. */}
          {ANALYTICS_ENABLED ? <Analytics /> : null}
          {/* Site assistant: client-only island, renders nothing on the server. */}
          <AssistantBubble />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
