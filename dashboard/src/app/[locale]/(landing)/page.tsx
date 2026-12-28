/**
 * Landing Page
 *
 * Marketing home page for the Bypass Discord Music Bot
 */

import { JsonLd } from "@/components/JsonLd";
import CommandIndex from "@/components/landing/CommandIndex";
import Comparison from "@/components/landing/Comparison";
import FAQ from "@/components/landing/FAQ";
import Features from "@/components/landing/Features";
import Hero from "@/components/landing/Hero";
import Pricing from "@/components/landing/Pricing";
import Reviews from "@/components/landing/Reviews";
import Stages from "@/components/landing/Stages";
import Trust from "@/components/landing/Trust";
import { FAQ_IDS } from "@/data/faq";
import type { Locale } from "@/i18n/locales";
import { localizedPath } from "@/i18n/seo";
import { getPublicStats, getRepoPushedAt } from "@/lib/public-stats";
import { getTestimonials } from "@/lib/testimonials";
import { getTrustpilotPage } from "@/lib/trustpilot";
import { FOUNDER_PRICE_USD, LANGUAGE_COUNT, SITE_NAME, SITE_URL } from "@/lib/site";
import { getTranslations, setRequestLocale } from "next-intl/server";

/*
 * Static HTML, regenerated at most once a minute so the live numbers (servers,
 * members, player status) stay current. The Docker build has no Redis, so the
 * build-time render has no numbers and the first request after a deploy
 * regenerates it.
 */
export const revalidate = 60;

const FEATURE_LIST = ["sources", "playlists", "queue", "filters", "lyrics", "voteSkip", "dashboard", "languages", "modules"] as const;

/**
 * Structured data: site identity, the bot as a software product, and the FAQ,
 * in the page's language with URLs to the page's own language.
 * The featured feedback quotes and the Trustpilot reviews are deliberately NOT marked up as Review or
 * AggregateRating: Google's policy excludes self-serving reviews.
 */
async function structuredData(locale: Locale) {
  const t = await getTranslations({ locale, namespace: "landing" });
  const meta = await getTranslations({ locale, namespace: "meta" });
  const url = (path: string) => `${SITE_URL}${localizedPath(locale, path)}`;
  const home = locale === "en" ? `${SITE_URL}/` : url("/");
  const description = meta("description");
  // One object with its @context at the top: a browser helper that reads a page's JSON-LD (Safari 26.4, Sentry
  // BYPASS-WEB-2) breaks on a list of them.
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        name: SITE_NAME,
        url: home,
        description,
        inLanguage: locale,
      },
      {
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
        "@type": "FAQPage",
        inLanguage: locale,
        mainEntity: FAQ_IDS.map((id) => ({
          "@type": "Question",
          name: t(`client.faq.items.${id}.question`),
          acceptedAnswer: { "@type": "Answer", text: t(`client.faq.items.${id}.answer`) },
        })),
      },
    ],
  };
}

export default async function LandingPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [stats, pushedAt, testimonials, trustpilot, jsonLd] = await Promise.all([
    getPublicStats(),
    getRepoPushedAt(),
    getTestimonials(),
    getTrustpilotPage(),
    structuredData(locale),
  ]);
  return (
    <>
      <JsonLd data={jsonLd} />
      <Hero />
      <Stages stats={stats} />
      {/*
        Everything after the stages renders lazily (content-visibility, see
        `below-fold` in globals.css). Each wrapper reserves its section's measured
        height per breakpoint (390 / 768 / 1440 px wide, rounded up): with one
        generic placeholder the scrollbar jumped as sections rendered, and the
        footer sat over the taller sections' links until they did.
      */}
      <div className="below-fold [--fold-h:3700px] md:[--fold-h:2350px] lg:[--fold-h:1750px]">
        <Features />
      </div>
      <div className="below-fold [--fold-h:1700px] md:[--fold-h:1200px] lg:[--fold-h:760px]">
        <Comparison />
      </div>
      <div className="below-fold [--fold-h:1080px] md:[--fold-h:780px] lg:[--fold-h:580px]">
        <Trust stats={stats} pushedAt={pushedAt} testimonials={testimonials} />
      </div>
      {trustpilot ? (
        <div className={`below-fold ${trustpilot.reviews.length > 0 ? "[--fold-h:1930px] md:[--fold-h:1160px] lg:[--fold-h:910px]" : "[--fold-h:420px] md:[--fold-h:360px] lg:[--fold-h:340px]"}`}>
          <Reviews page={trustpilot} />
        </div>
      ) : null}
      <div className="below-fold [--fold-h:1880px] md:[--fold-h:1540px] lg:[--fold-h:910px]">
        <Pricing />
      </div>
      <div className="below-fold [--fold-h:2190px] md:[--fold-h:1350px] lg:[--fold-h:1010px]">
        <CommandIndex />
      </div>
      <div className="below-fold [--fold-h:1500px] md:[--fold-h:1230px] lg:[--fold-h:1010px]">
        <FAQ />
      </div>
    </>
  );
}
