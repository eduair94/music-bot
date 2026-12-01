/**
 * Hub for the "alternative to X" pages in data/alternatives.ts.
 */

import SectionHeader from "@/components/landing/SectionHeader";
import { localizeAlternatives } from "@/data/alternatives";
import { asTranslate } from "@/data/translate";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FaDiscord } from "react-icons/fa";
import { social } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "alternatives.hub" });
  const title = t("title");
  const description = t("description");
  return {
    title,
    description,
    alternates: pageAlternates(locale, "/alternatives"),
    ...social({ locale, title, description, url: localizedPath(locale, "/alternatives") }),
  };
}

export default async function AlternativesPage({ params }: Props) {
  setRequestLocale((await params).locale as Locale);
  const t = await getTranslations("alternatives");
  const { alternatives, bypassSummary } = localizeAlternatives(asTranslate(t));

  return (
    <div className="pt-18">
      <section className="pt-16 pb-20 lg:pt-24 lg:pb-24" aria-labelledby="alternatives-title">
        <div className="shell">
          <SectionHeader
            as="h1"
            id="alternatives-title"
            title={t("hub.heading")}
            lede={t("hub.lede", { summary: bypassSummary })}
          />

          <ul className="grid gap-x-8 md:grid-cols-2" role="list">
            {alternatives.map((alt) => (
              <li key={alt.slug} className="border-t border-line py-6">
                <p className="console-label">{alt.status}</p>
                <h2 className="mt-2 font-display text-2xl font-semibold text-cream">
                  <Link prefetch={false}
                    href={`/alternatives/${alt.slug}`}
                    className="underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-amber"
                  >
                    {t("altLink", { name: alt.name })}
                  </Link>
                </h2>
                <p className="mt-2 text-dune leading-relaxed text-pretty">{alt.description}</p>
              </li>
            ))}
          </ul>

          <div className="mt-12 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/invite?ref=site-alternative"
              prefetch={false}
              data-track-location="alternatives-hub"
              className="inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot"
            >
              <FaDiscord className="h-5 w-5" aria-hidden="true" />
              {t("addBypass")}
            </Link>
            <Link prefetch={false}
              href="/compare"
              className="inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60"
            >
              {t("hub.compare")}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
