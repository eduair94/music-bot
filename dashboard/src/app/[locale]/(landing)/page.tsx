/**
 * Landing Page
 *
 * Marketing home page for the Bypass Discord Music Bot
 */

import CommandIndex from "@/components/landing/CommandIndex";
import Comparison from "@/components/landing/Comparison";
import FAQ from "@/components/landing/FAQ";
import Features from "@/components/landing/Features";
import Hero from "@/components/landing/Hero";
import Pricing from "@/components/landing/Pricing";
import Trust from "@/components/landing/Trust";
import { FAQ_IDS } from "@/data/faq";
import type { Locale } from "@/i18n/locales";
import { localizedPath } from "@/i18n/seo";
import { getPublicStats, getRepoPushedAt } from "@/lib/public-stats";
import { getTestimonials } from "@/lib/testimonials";
import { FOUNDER_PRICE_USD, LANGUAGE_COUNT, SITE_NAME, SITE_URL } from "@/lib/site";
import { getTranslations, setRequestLocale } from "next-intl/server";

/*
 * Static HTML, regenerated at most once a minute so the live numbers (servers,
 * members, player status) stay current. The Docker build has no Redis, so the
 * build-time render has no numbers and the first request after a deploy
 * regenerates it.
 */
export const revalidate = 60;

const FEATURE_LIST = ["sources", "playlists", "queue", "filters", "lyrics", "voteSkip", "dashboard", "languages"] as const;

/**
 * Structured data: site identity, the bot as a software product, and the FAQ,
 * in the page's language with URLs to the page's own language.
 * The featured feedback quotes are deliberately NOT marked up as Review or
 * AggregateRating: Google's policy excludes self-serving reviews.
 */
async function structuredData(locale: Locale) {
  const t = await getTranslations({ locale, namespace: "landing" });
  const meta = await getTranslations({ locale, namespace: "meta" });
  const url = (path: string) => `${SITE_URL}${localizedPath(locale, path)}`;
  const home = locale === "en" ? `${SITE_URL}/` : url("/");
  const description = meta("description");
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: SITE_NAME,
      url: home,
      description,
      inLanguage: locale,
    },
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: SITE_NAME,
      alternateName: `${SITE_NAME} — ${meta("tagline")}`,
      url: home,
      description,
      applicationCategory: "MultimediaApplication",
      applicationSubCategory: t("home.structuredData.subCategory"),
      operatingSystem: "Discord",
      installUrl: url("/invite"),
      softwareHelp: url("/commands"),
      featureList: FEATURE_LIST.map((key) => t(`home.structuredData.features.${key}`, { count: LANGUAGE_COUNT })),
      offers: [
        {
          "@type": "Offer",
          name: t("pricing.tiers.free.name"),
          price: "0",
          priceCurrency: "USD",
        },
        {
          "@type": "Offer",
          name: "Founder",
          price: FOUNDER_PRICE_USD.toFixed(2),
          priceCurrency: "USD",
          url: `${home}#pricing`,
        },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      inLanguage: locale,
      mainEntity: FAQ_IDS.map((id) => ({
        "@type": "Question",
        name: t(`client.faq.items.${id}.question`),
        acceptedAnswer: { "@type": "Answer", text: t(`client.faq.items.${id}.answer`) },
      })),
    },
  ];
}

export default async function LandingPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [stats, pushedAt, testimonials, jsonLd] = await Promise.all([
    getPublicStats(),
    getRepoPushedAt(),
    getTestimonials(),
    structuredData(locale),
  ]);
  return (
    <>
      <script
        type="application/ld+json"
        // JSON is escaped so a "<" in copy can never close the script tag.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <Hero stats={stats} />
      {/* Everything after the hero renders lazily (content-visibility); see `below-fold` in globals.css. */}
      <div className="below-fold">
        <Features />
      </div>
      <div className="below-fold">
        <Comparison />
      </div>
      <div className="below-fold">
        <Trust stats={stats} pushedAt={pushedAt} testimonials={testimonials} />
      </div>
      <div className="below-fold">
        <Pricing />
      </div>
      <div className="below-fold">
        <CommandIndex />
      </div>
      <div className="below-fold">
        <FAQ />
      </div>
    </>
  );
}
