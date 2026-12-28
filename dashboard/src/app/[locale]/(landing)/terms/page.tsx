/**
 * Terms of Service Page
 *
 * Displays the terms of service for Bypass Discord Music Bot
 */

import { mailLink } from "@/components/landing/MailLink";
import type { Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { Metadata } from "next";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { social } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

/** Month the terms below were last changed (shown as month and year). */
const UPDATED = "2026-12";

/** Sections that are a heading and one paragraph, in page order after the lists (t6 onwards). */
const PLAIN_SECTIONS = [
  "userContent",
  "ip",
  "thirdParty",
  "warranties",
  "liability",
  "modifications",
  "termination",
  "changes",
  "law",
] as const;
const ACCEPTABLE_USE_ITEMS = [
  "illegal",
  "exploit",
  "automation",
  "rateLimits",
  "harass",
  "ip",
  "content",
  "resell",
] as const;
const PREMIUM_ITEMS = ["patreonTerms", "asIs", "refunds", "linkedOnly", "revoke"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "legal.terms" });
  const description = t("description");
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(locale, "/terms"),
    ...social({ locale, title: t("ogTitle"), description, url: localizedPath(locale, "/terms") }),
  };
}

export default async function TermsOfServicePage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const tl = await getTranslations("legal");
  const t = await getTranslations("legal.terms");
  const format = await getFormatter();
  const showNotice = locale !== "en";

  return (
    <div>
      <section className="section-y">
        <div className="shell-wide">
          <article className="max-w-3xl legal">
            <h1 className="font-display text-4xl md:text-5xl font-bold tracking-tight mb-4 text-balance">
              {t("title")}
            </h1>
            <p className={showNotice ? "text-dune" : "text-dune mb-10"}>
              {tl.rich("lastUpdated", {
                date: format.dateTime(new Date(`${UPDATED}-01T00:00:00Z`), {
                  year: "numeric",
                  month: "long",
                  timeZone: "UTC",
                }),
                time: (chunks) => <time dateTime={UPDATED}>{chunks}</time>,
              })}
            </p>
            {showNotice ? <p className="text-dune text-sm mb-10">{tl("translationNotice")}</p> : null}

            <section aria-labelledby="t1">
              <h2 id="t1">{t("acceptance.heading")}</h2>
              <p>{t("acceptance.body")}</p>
            </section>

            <section aria-labelledby="t2">
              <h2 id="t2">{t("service.heading")}</h2>
              <p>{t("service.body")}</p>
            </section>

            <section aria-labelledby="t3">
              <h2 id="t3">{t("eligibility.heading")}</h2>
              <p>{t("eligibility.body")}</p>
            </section>

            <section aria-labelledby="t4">
              <h2 id="t4">{t("acceptableUse.heading")}</h2>
              <p>{t("acceptableUse.lead")}</p>
              <ul>
                {ACCEPTABLE_USE_ITEMS.map((id) => (
                  <li key={id}>{t(`acceptableUse.items.${id}`)}</li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="t5">
              <h2 id="t5">{t("premium.heading")}</h2>
              <p>{t("premium.lead")}</p>
              <ul>
                {PREMIUM_ITEMS.map((id) => (
                  <li key={id}>{t(`premium.items.${id}`)}</li>
                ))}
              </ul>
            </section>

            {PLAIN_SECTIONS.map((id, i) => (
              <section key={id} aria-labelledby={`t${i + 6}`}>
                <h2 id={`t${i + 6}`}>{t(`${id}.heading`)}</h2>
                <p>{t(`${id}.body`)}</p>
              </section>
            ))}

            <section aria-labelledby="t15">
              <h2 id="t15">{t("contact.heading")}</h2>
              <p>{t.rich("contact.body", mailLink)}</p>
            </section>
          </article>
        </div>
      </section>
    </div>
  );
}
