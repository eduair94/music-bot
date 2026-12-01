/**
 * Comparison page: Bypass next to other Discord music bots, from
 * src/data/comparison.ts. Every competitor claim links to the vendor's own page
 * or its Discord App Directory listing; nothing here is opinion or a review.
 */

import {
  botFit,
  cellValue,
  checkedDate,
  columnHint,
  columnLabel,
  noteText,
  retiredStatus,
  sourceLabel,
  type CompareT,
} from "@/components/landing/compareCopy";
import SectionHeader from "@/components/landing/SectionHeader";
import { bots, columns, retiredBots, sourceGroups, type Bot, type Column, type RetiredBot, type Source } from "@/data/comparison";
import { Link } from "@/i18n/navigation";
import { LOCALE_INFO, type Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FaDiscord } from "react-icons/fa";
import { social } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "landing.compare.meta" });
  const title = t("title");
  const description = t("description");
  const card = social({ locale, title, description, url: localizedPath(locale, "/compare") });
  return {
    title,
    description,
    alternates: pageAlternates(locale, "/compare"),
    ...card,
    openGraph: { ...card.openGraph, locale: LOCALE_INFO[locale].og },
  };
}

const subheading = "font-display text-3xl md:text-4xl font-bold tracking-[-0.02em] text-cream text-balance";
const bodyText = "text-dune leading-relaxed text-pretty";
const inlineLink =
  "text-cream underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-amber";
// inline-block + py-0.5: a 24px tap target for a link that stands on its own line.
const sourceLinkClass =
  "inline-block py-0.5 text-sm text-dust underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber";

const bypass = bots.find((b) => b.isBypass);
const competitors = bots.filter((b) => !b.isBypass);

/** Translators for the copy and "(opens in a new tab)", passed down the server tree. */
interface Copy {
  t: CompareT;
  newTab: string;
}

function SourceLink({ copy, source, children }: { copy: Copy; source: Source; children?: React.ReactNode }) {
  const label = sourceLabel(copy.t, source);
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer" className={sourceLinkClass}>
      {children ?? label}
      <span className="sr-only">
        {children ? `: ${label}` : ""} {copy.newTab}
      </span>
    </a>
  );
}

/** A table or list cell: the value, then its source on its own line. */
function CellBody({ copy, bot, column, sourceWord }: { copy: Copy; bot: Bot; column: Column; sourceWord: string }) {
  const cell = bot.cells[column.key];
  const value = cellValue(copy.t, bot, column, cell);
  if (value === null) return <span className="text-dust">{copy.t("notStated")}</span>;
  return (
    <>
      <span className={bot.isBypass ? "text-cream" : "text-dune"}>{value}</span>
      {cell.source ? (
        <span className="mt-1 block">
          <SourceLink copy={copy} source={cell.source}>
            {sourceWord}
          </SourceLink>
        </span>
      ) : null}
    </>
  );
}

function NoteList({ copy, owner }: { copy: Copy; owner: Bot | RetiredBot }) {
  return (
    <ul role="list">
      {owner.notes.map((note) => (
        <li key={note.id} className="border-t border-line py-3.5 first:border-t-0 first:pt-0">
          <p className={bodyText}>{noteText(copy.t, owner, note)}</p>
          {note.source ? (
            <p className="mt-1">
              <SourceLink copy={copy} source={note.source} />
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default async function ComparePage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const t = await getTranslations("landing.compare");
  const tl = await getTranslations("landing");
  const copy: Copy = { t: await getTranslations("landing.compareData"), newTab: tl("newTab") };
  const checkedLong = checkedDate(locale, "long");
  const checkedShort = checkedDate(locale, "short");
  const sourceWord = t("source");

  return (
    <div className="pt-18">
      <section className="pt-16 pb-20 lg:pt-24 lg:pb-24" aria-labelledby="compare-title">
        <div className="shell">
          <SectionHeader as="h1" id="compare-title" title={t("title")} lede={t("lede", { date: checkedLong })} />

          <div className="grid gap-x-8 gap-y-10 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <h2 className="font-display text-xl font-semibold text-cream">{t("fitTitle")}</h2>
              <p className={`mt-3 ${bodyText}`}>{bypass ? botFit(copy.t, bypass) : null}</p>
            </div>
            <div className="lg:col-span-6">
              <h2 className="font-display text-xl font-semibold text-cream">{t("otherTitle")}</h2>
              <ul className="mt-3 space-y-3" role="list">
                {competitors.map((bot) => (
                  <li key={bot.id} className={bodyText}>
                    <a href={`#${bot.id}`} className={inlineLink}>
                      {bot.name}
                    </a>
                    : {botFit(copy.t, bot)}
                  </li>
                ))}
                <li className={bodyText}>{copy.t("bypassCaveat")}</li>
              </ul>
            </div>
          </div>

          <div className="mt-12 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/invite?ref=site-compare"
              prefetch={false}
              data-track-location="compare"
              className="inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot"
            >
              <FaDiscord className="h-5 w-5" aria-hidden="true" />
              {tl("addToDiscord")}
            </Link>
            <a
              href="#sources"
              className="inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60"
            >
              {t("checkSources")}
            </a>
          </div>
        </div>
      </section>

      <section className="py-20 lg:py-24 bg-panel/40 border-y border-line" aria-labelledby="table-title">
        <div className="shell">
          <h2 id="table-title" className={subheading}>
            {t("sideBySide")}
          </h2>
          <p className={`mt-4 max-w-[40rem] text-lg ${bodyText}`}>{t("notStatedNote")}</p>

          {/* Desktop: one row per dimension, one column per bot */}
          <div className="mt-10 hidden lg:block overflow-hidden rounded-2xl border border-line bg-panel">
            <table className="w-full table-fixed text-left">
              <caption className="sr-only">
                {t("tableCaption", { others: competitors.map((b) => b.name).join(", "), date: checkedShort })}
              </caption>
              <colgroup>
                <col className="w-[20%]" />
                {bots.map((bot) => (
                  <col key={bot.id} className="w-[20%]" />
                ))}
              </colgroup>
              <thead>
                <tr className="border-b border-line">
                  <td className="px-5 py-4" />
                  {bots.map((bot) => (
                    <th
                      key={bot.id}
                      scope="col"
                      className={`px-5 py-4 font-display text-lg font-semibold text-cream ${bot.isBypass ? "bg-panel-raised" : ""}`}
                    >
                      {bot.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {columns.map((column) => {
                  const hint = columnHint(copy.t, column);
                  return (
                    <tr key={column.key} className="border-b border-line last:border-0">
                      <th scope="row" className="px-5 py-5 align-top font-normal">
                        <span className="block text-sm font-medium text-cream">{columnLabel(copy.t, column)}</span>
                        {hint ? <span className="mt-1 block text-sm text-dust text-pretty">{hint}</span> : null}
                      </th>
                      {bots.map((bot) => (
                        <td
                          key={bot.id}
                          className={`px-5 py-5 align-top text-[0.9375rem] leading-relaxed text-pretty ${bot.isBypass ? "bg-panel-raised" : ""}`}
                        >
                          <CellBody copy={copy} bot={bot} column={column} sourceWord={sourceWord} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile and tablet: one block per bot */}
          <ul className="mt-10 lg:hidden" role="list">
            {bots.map((bot) => (
              <li
                key={bot.id}
                className={`border-t border-line last:border-b py-6 ${bot.isBypass ? "-mx-[var(--gutter)] px-[var(--gutter)] bg-panel-raised" : ""}`}
              >
                <h3 className="font-display text-xl font-semibold text-cream">{bot.name}</h3>
                <dl className="mt-4 grid gap-4 sm:grid-cols-2 sm:gap-x-8">
                  {columns.map((column) => (
                    <div key={column.key}>
                      <dt className="console-label">{columnLabel(copy.t, column)}</dt>
                      <dd className="mt-1 leading-relaxed text-pretty">
                        <CellBody copy={copy} bot={bot} column={column} sourceWord={sourceWord} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="py-20 lg:py-24" aria-labelledby="notes-title">
        <div className="shell">
          <h2 id="notes-title" className={subheading}>
            {t("botByBot")}
          </h2>
          <div className="mt-10">
            {bots.map((bot) => (
              <div
                key={bot.id}
                id={bot.id}
                className="grid scroll-mt-24 gap-x-8 gap-y-4 border-t border-line py-8 lg:grid-cols-12"
              >
                <h3 className="font-display text-2xl font-semibold text-cream lg:col-span-4">{bot.name}</h3>
                <div className="lg:col-span-8">
                  <NoteList copy={copy} owner={bot} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-20 lg:py-24 bg-panel/40 border-y border-line" aria-labelledby="retired-title">
        <div className="shell">
          <h2 id="retired-title" className={subheading}>
            {t("retiredTitle")}
          </h2>
          <p className={`mt-4 max-w-[40rem] text-lg ${bodyText}`}>{t("retiredLede")}</p>
          <div className="mt-10 grid gap-x-8 gap-y-10 lg:grid-cols-2">
            {retiredBots.map((bot) => (
              <div key={bot.id} id={bot.id} className="scroll-mt-24 border-t border-line pt-6">
                <h3 className="font-display text-xl font-semibold text-cream">{bot.name}</h3>
                <p className="mt-1 text-sm text-dust">{retiredStatus(copy.t, bot)}</p>
                <div className="mt-4">
                  <NoteList copy={copy} owner={bot} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="sources" className="scroll-mt-24 py-20 lg:py-24" aria-labelledby="sources-title">
        <div className="shell">
          <h2 id="sources-title" className={subheading}>
            {t("sourcesTitle")}
          </h2>
          <p className={`mt-4 max-w-[40rem] text-lg ${bodyText}`}>{t("sourcesLede", { date: checkedLong })}</p>
          <div className="mt-10 grid gap-x-8 gap-y-10 md:grid-cols-2">
            {sourceGroups.map((group) => (
              <div key={group.id} className="border-t border-line pt-5">
                <h3 className="font-display text-lg font-semibold text-cream">{group.name}</h3>
                <ul className="mt-3 space-y-3" role="list">
                  {group.sources.map((source) => (
                    <li key={source.url}>
                      <p className="text-sm text-dune text-pretty">{sourceLabel(copy.t, source)}</p>
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 inline-block break-all font-mono text-[0.8125rem] text-dust underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber"
                      >
                        {source.url}
                        <span className="sr-only"> {copy.newTab}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-20 lg:py-24 bg-panel/40 border-t border-line" aria-labelledby="method-title">
        <div className="shell grid gap-x-8 gap-y-10 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <h2 id="method-title" className={subheading}>
              {t("methodTitle")}
            </h2>
            <div className={`mt-6 space-y-4 ${bodyText}`}>
              <p>{t("method.read", { date: checkedLong })}</p>
              <p>{t("method.leftOut")}</p>
              <p>{t("method.replaced")}</p>
            </div>
          </div>
          <div className="lg:col-span-4 lg:col-start-9">
            <h2 className="font-display text-xl font-semibold text-cream">{t("errorTitle")}</h2>
            <p className={`mt-3 ${bodyText}`}>{t("errorBody")}</p>
            <Link
              href="/support"
              prefetch={false}
              className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-line-strong px-5 text-sm font-semibold text-cream transition-colors hover:border-amber/60"
            >
              <FaDiscord className="h-4 w-4" aria-hidden="true" />
              {t("reportCta")}
            </Link>
            <p className="mt-4 text-sm text-dust">
              {t.rich("readMore", {
                pricing: (chunks) => (
                  <Link prefetch={false} href="/#pricing" className={inlineLink}>
                    {chunks}
                  </Link>
                ),
                status: (chunks) => (
                  <Link href="/status" prefetch={false} className={inlineLink}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
