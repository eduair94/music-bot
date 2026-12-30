/**
 * Privacy Policy Page
 *
 * Displays the privacy policy for Bypass Discord Music Bot
 */

import { mailLink } from "@/components/landing/MailLink";
import CookieSettingsButton from "@/components/analytics/CookieSettingsButton";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { ANALYTICS_ENABLED } from "@/lib/analytics/config";
import { Metadata } from "next";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { social } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

/** Day the policy text below was last changed (UTC). */
const UPDATED = "2026-12-30";

const linkClass = "text-amber underline underline-offset-2 transition-colors hover:text-amber-hot";

const COLLECT_ITEMS = [
  "userIds",
  "serverIds",
  "commandUsage",
  "playbackHistory",
  "playlists",
  "premiumStatus",
  "supportJoin",
  "privateBotTokens",
  "connectedAccounts",
  "modules",
  "aiCharacters",
  "analytics",
  "assistant",
] as const;
const USE_ITEMS = ["maintain", "preferences", "features", "premium", "improve", "support"] as const;
const THIRD_PARTY_ITEMS = [
  "discord",
  "youtube",
  "youtubeApi",
  "spotify",
  "lastfm",
  "listenbrainz",
  "soundcloud",
  "radio",
  "patreon",
  "lyrics",
  "analytics",
  "anthropic",
  "cloudflare",
] as const;
const RIGHTS_ITEMS = ["access", "correction", "deletion", "export", "optOut"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "legal.privacy" });
  const description = t("description");
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(locale, "/privacy"),
    ...social({ locale, title: t("ogTitle"), description, url: localizedPath(locale, "/privacy") }),
  };
}

export default async function PrivacyPolicyPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const tl = await getTranslations("legal");
  const t = await getTranslations("legal.privacy");
  const format = await getFormatter();
  const showNotice = locale !== "en";

  const b = (chunks: ReactNode) => <strong>{chunks}</strong>;
  const code = (chunks: ReactNode) => <code>{chunks}</code>;
  /** An external link that opens in a new tab, announced to screen readers. */
  const ext = (href: string) =>
    function ExternalLink(chunks: ReactNode) {
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {chunks}
          <span className="sr-only"> {tl("newTab")}</span>
        </a>
      );
    };
  const googlePrivacy = ext("https://policies.google.com/privacy");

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
                date: format.dateTime(new Date(`${UPDATED}T00:00:00Z`), {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                  timeZone: "UTC",
                }),
                time: (chunks) => <time dateTime={UPDATED}>{chunks}</time>,
              })}
            </p>
            {showNotice ? <p className="text-dune text-sm mb-10">{tl("translationNotice")}</p> : null}

            <section aria-labelledby="p1">
              <h2 id="p1">{t("intro.heading")}</h2>
              <p>{t("intro.body")}</p>
            </section>

            <section aria-labelledby="p2">
              <h2 id="p2">{t("collect.heading")}</h2>
              <p>{t("collect.lead")}</p>
              <ul>
                {COLLECT_ITEMS.map((id) => (
                  <li key={id}>{t.rich(`collect.items.${id}`, { b, code })}</li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="p3">
              <h2 id="p3">{t("use.heading")}</h2>
              <p>{t("use.lead")}</p>
              <ul>
                {USE_ITEMS.map((id) => (
                  <li key={id}>{t(`use.items.${id}`)}</li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="p4">
              <h2 id="p4">{t("storage.heading")}</h2>
              <p>{t("storage.body")}</p>
            </section>

            <section aria-labelledby="p5">
              <h2 id="p5">{t("retention.heading")}</h2>
              <p>{t("retention.body")}</p>
            </section>

            <section aria-labelledby="p6">
              <h2 id="p6">{t("thirdParty.heading")}</h2>
              <p>{t("thirdParty.lead")}</p>
              <ul>
                {THIRD_PARTY_ITEMS.map((id) => (
                  <li key={id}>{t.rich(`thirdParty.items.${id}`, { b, code })}</li>
                ))}
              </ul>
              <p>{t("thirdParty.outro")}</p>
            </section>

            <section id="connected-accounts" aria-labelledby="p7">
              <h2 id="p7">{t("connected.heading")}</h2>
              <p>{t.rich("connected.intro", { code })}</p>
              <p>{t.rich("connected.youtube", { b, code })}</p>
              <ul>
                <li>{t("connected.youtubeItems.channel")}</li>
                <li>{t.rich("connected.youtubeItems.playlists", { code })}</li>
              </ul>
              <p>{t("connected.youtubeNever")}</p>
              <p>{t.rich("connected.spotify", { b, code })}</p>
              <p>{t.rich("connected.store", { b, code })}</p>
              <p>{t.rich("connected.never", { b })}</p>
              <p>
                {t.rich("connected.disconnect", {
                  b,
                  google: ext("https://myaccount.google.com/permissions"),
                  spotify: ext("https://www.spotify.com/account/apps/"),
                })}
              </p>
              <p>
                {t.rich("connected.googlePolicy", {
                  policy: ext("https://developers.google.com/terms/api-services-user-data-policy"),
                })}
              </p>
              <p>
                {t.rich("connected.youtubeTerms", {
                  terms: ext("https://www.youtube.com/t/terms"),
                  privacy: googlePrivacy,
                })}
              </p>
              <p>
                {t.rich("connected.lastfm", {
                  b,
                  code,
                  lastfm: ext("https://www.last.fm/settings/applications"),
                  lastfmPolicy: ext("https://www.last.fm/legal/privacy"),
                })}
              </p>
              <p>
                {t.rich("connected.listenbrainz", {
                  b,
                  code,
                  listenbrainzPolicy: ext("https://metabrainz.org/privacy"),
                })}
              </p>
              <p>{t.rich("connected.listenAlong", { b, code })}</p>
              <p>{t.rich("connected.activity", { b, code })}</p>
            </section>

            <section id="cookies" aria-labelledby="p8">
              <h2 id="p8">{t("cookies.heading")}</h2>
              <p>{t("cookies.intro")}</p>
              <ul>
                <li>{t.rich("cookies.ga", { b, code, link: googlePrivacy })}</li>
                <li>
                  {t.rich("cookies.clarity", {
                    b,
                    code,
                    link: ext("https://www.microsoft.com/privacy/privacystatement"),
                  })}
                </li>
                <li>{t.rich("cookies.firstTouch", { b, code })}</li>
                <li>{t.rich("cookies.visits", { b })}</li>
                <li>{t.rich("cookies.sentry", { b, link: ext("https://sentry.io/privacy/") })}</li>
              </ul>
              <p>{t.rich("cookies.choice", { b, code })}</p>
              {ANALYTICS_ENABLED ? (
                <p>
                  <CookieSettingsButton className={`${linkClass} font-semibold`} />
                </p>
              ) : null}
            </section>

            <section aria-labelledby="p9">
              <h2 id="p9">{t("invites.heading")}</h2>
              <p>{t("invites.clicks")}</p>
              <p>{t("invites.joins")}</p>
            </section>

            <section aria-labelledby="p10">
              <h2 id="p10">{t("feedback.heading")}</h2>
              <p>{t.rich("feedback.body", { code })}</p>
            </section>

            <section id="assistant" aria-labelledby="p11">
              <h2 id="p11">{t("assistant.heading")}</h2>
              <p>
                {t.rich("assistant.intro", {
                  page: (chunks) => (
                    <Link prefetch={false} href="/assistant" className={linkClass}>
                      {chunks}
                    </Link>
                  ),
                  link: ext("https://www.anthropic.com/legal/privacy"),
                })}
              </p>
              <p>{t("assistant.signedIn")}</p>
              <p>{t("assistant.records")}</p>
              <p>{t("assistant.browser")}</p>
              <p>{t("assistant.images")}</p>
            </section>

            <section aria-labelledby="p12">
              <h2 id="p12">{t("rights.heading")}</h2>
              <p>{t("rights.lead")}</p>
              <ul>
                {RIGHTS_ITEMS.map((id) => (
                  <li key={id}>{t(`rights.items.${id}`)}</li>
                ))}
              </ul>
              <p>{t.rich("rights.outro", mailLink)}</p>
            </section>

            <section aria-labelledby="p13">
              <h2 id="p13">{t("children.heading")}</h2>
              <p>{t("children.body")}</p>
            </section>

            <section aria-labelledby="p14">
              <h2 id="p14">{t("changes.heading")}</h2>
              <p>{t("changes.body")}</p>
            </section>

            <section aria-labelledby="p15">
              <h2 id="p15">{t("contact.heading")}</h2>
              <p>{t.rich("contact.body", mailLink)}</p>
            </section>
          </article>
        </div>
      </section>
    </div>
  );
}
