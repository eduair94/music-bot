/**
 * Public changelog: the releases of shared/changelog.ts and the smaller
 * improvements of data/updates.ts, day by day. Entries are in English in every
 * language, like the posts in the Discord server.
 */

import SectionHeader from "@/components/landing/SectionHeader";
import { UPDATES } from "@/data/updates";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { changelogDays, inlineParts } from "@/lib/changelog";
import { social } from "@/lib/seo";
import { Metadata } from "next";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { CHANGELOG } from "../../../../../../shared/changelog";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "landing.changelog.meta" });
  const description = t("description");
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(locale, "/changelog"),
    ...social({ locale, title: t("ogTitle"), description, url: localizedPath(locale, "/changelog") }),
  };
}

function Line({ text }: { text: string }) {
  return inlineParts(text).map(({ text: piece, bold, code }, i) => {
    const inner: ReactNode = code ? <code className="font-mono text-[0.92em] text-cream wrap-anywhere">{piece}</code> : piece;
    return bold ? (
      <strong key={i} className="font-semibold text-cream">
        {inner}
      </strong>
    ) : (
      <span key={i}>{inner}</span>
    );
  });
}

const list = "grid gap-x-8 gap-y-5 md:grid-cols-2";
const item = "border-t border-line pt-3 text-[15px] leading-relaxed text-dune text-pretty wrap-anywhere";

export default async function ChangelogPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const t = await getTranslations("landing.changelog");
  const format = await getFormatter();
  const days = changelogDays(CHANGELOG, UPDATES);

  return (
    <section className="page-intro" aria-labelledby="changelog-title">
      <div className="shell-wide">
        <SectionHeader
          as="h1"
          id="changelog-title"
          title={t("title")}
          lede={
            <>
              {t.rich("lede", {
                link: (chunks) => (
                  <Link href="/support" prefetch={false} className="text-cream underline underline-offset-4 decoration-line-strong hover:decoration-amber">
                    {chunks}
                  </Link>
                ),
              })}
              {locale !== "en" && ` ${t("inEnglish")}`}
            </>
          }
        />

        <ol>
          {days.map((day) => (
            <li key={day.date} className="grid gap-x-8 gap-y-5 border-t border-ink py-8 lg:grid-cols-12">
              <h2 className="bill text-[28px] lg:col-span-3">
                <time dateTime={day.date}>
                  {format.dateTime(new Date(`${day.date}T00:00:00Z`), { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}
                </time>
              </h2>
              <div className="space-y-8 lg:col-span-9" lang="en" dir="ltr">
                {day.releases.map((release) => (
                  <section key={release.version} aria-labelledby={`v${release.version}`}>
                    <h3 id={`v${release.version}`} className="mb-4 scroll-mt-24 text-xl font-semibold text-cream">
                      <span className="font-mono text-amber">v{release.version}</span> {release.title}
                    </h3>
                    <ul className={list}>
                      {release.items.map((text) => (
                        <li key={text} className={item}>
                          <Line text={text} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
                {day.updates.length > 0 && (
                  <ul className={list}>
                    {day.updates.map((update) => (
                      <li key={update.id} id={update.id} className={`${item} scroll-mt-24`}>
                        <span className="console-label mb-1 block" lang={locale}>
                          {t(`kinds.${update.kind}`)}
                        </span>
                        <Line text={update.text} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
