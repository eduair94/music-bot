/**
 * Where Discord sends someone after they add the bot, from /invite or from a
 * listing's raw OAuth link (`redirect_uri=<site>/invite/added&state=<listing ref>`).
 *
 * With a listing's state, logs an attribution click for exactly that guild
 * (see shared/growth.ts; /invite logged its own). Then shows the next steps
 * and the way into our server. `?error=access_denied` means they cancelled.
 * The OAuth `code` in the query is never exchanged, and leaves the address
 * before the analytics tags read it.
 */

import CommandText from "@/components/landing/CommandText";
import SectionHeader from "@/components/landing/SectionHeader";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/locales";
import { DROP_OAUTH_CODE_SCRIPT } from "@/lib/analytics/scripts";
import { addedGuildId, buildRedirectClick } from "@/lib/invite-click";
import { humanInviteRequest, recordClick } from "@/lib/invite-record";
import { DISCORD_INVITE } from "@/lib/site";
import { randomUUID } from "crypto";
import { JOIN_PASS_HOURS } from "../../../../../../../shared/crew";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FaDiscord } from "react-icons/fa";

export const dynamic = "force-dynamic";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "landing.inviteAdded" });
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
  };
}

type SearchParams = Record<string, string | string[] | undefined>;

async function logRedirect(searchParams: SearchParams): Promise<void> {
  try {
    const req = await humanInviteRequest(searchParams);
    if (!req) return;
    const click = buildRedirectClick(req, randomUUID(), Date.now());
    if (click) await recordClick(click);
  } catch (error) {
    console.warn("[invite] redirect click logging failed:", (error as Error)?.message ?? error);
  }
}

const primaryButton =
  "inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot";
const outlineButton =
  "inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60";

const STEPS = [
  { id: "join", cmd: undefined },
  { id: "play", cmd: "/play" },
  { id: "tune", cmd: "/settings" },
] as const;

/** What joining our server gives (services/hq/crew.ts in the bot). */
const PERKS = ["pass", "card", "xp"] as const;

export default async function InviteAddedPage({
  params: routeParams,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  setRequestLocale((await routeParams).locale as Locale);
  const t = await getTranslations("landing.inviteAdded");
  const tl = await getTranslations("landing");
  const params = await searchParams.catch(() => ({}) as SearchParams);
  const cancelled = Boolean(params.error);
  if (!cancelled) await logRedirect(params);

  if (cancelled) {
    return (
      <div>
        <section className="section-y" aria-labelledby="added-title">
          <div className="shell-wide">
            <SectionHeader
              as="h1"
              id="added-title"
              title={t("cancelled.title")}
              lede={t("cancelled.lede")}
            />
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link href="/invite?ref=site-cta" prefetch={false} className={primaryButton}>
                <FaDiscord className="h-5 w-5" aria-hidden="true" />
                {t("cancelled.tryAgain")}
              </Link>
              <Link prefetch={false} href="/install" className={outlineButton}>
                {t("cancelled.setupGuide")}
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const guildId = addedGuildId(params);

  return (
    <div>
      <script dangerouslySetInnerHTML={{ __html: DROP_OAUTH_CODE_SCRIPT }} />
      <section className="section-y" aria-labelledby="added-title">
        <div className="shell-wide">
          <SectionHeader
            as="h1"
            id="added-title"
            title={t("title")}
            lede={t("lede")}
          />
          <ol className="mt-2 grid gap-x-8 gap-y-8 lg:grid-cols-3" role="list">
            {STEPS.map((step, i) => (
              <li key={step.id} className="border-t border-line pt-5">
                <p className="font-mono text-sm text-dust tabular-nums" aria-hidden="true">
                  {String(i + 1).padStart(2, "0")}
                </p>
                <h2 className="mt-3 font-display text-xl font-semibold text-cream">{t(`steps.${step.id}.title`)}</h2>
                <p className="mt-2 text-dune leading-relaxed text-pretty">{t(`steps.${step.id}.body`)}</p>
                {step.cmd ? (
                  <p className="mt-3">
                    <CommandText>{step.cmd}</CommandText>
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
          {guildId ? (
            <div className="mt-10 flex flex-col sm:flex-row">
              <a
                href={`https://discord.com/channels/${guildId}`}
                className={primaryButton}
                rel="noopener"
                data-track="open_server_click"
                data-track-location="invite-added"
              >
                <FaDiscord className="h-5 w-5" aria-hidden="true" />
                {t("openServer")}
              </a>
            </div>
          ) : null}
          <div className="mt-14 border-t border-line pt-8">
            <h2 className="font-display text-2xl font-semibold text-cream">{t("community.title")}</h2>
            <p className="mt-2 max-w-2xl text-dune leading-relaxed text-pretty">{t("community.body")}</p>
            <ul className="mt-4 max-w-2xl list-disc space-y-2 pl-5 text-dune leading-relaxed" role="list">
              {PERKS.map((perk) => (
                <li key={perk}>{t(`community.perks.${perk}`, { hours: JOIN_PASS_HOURS })}</li>
              ))}
            </ul>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a href={DISCORD_INVITE} className={primaryButton} rel="noopener" data-track-location="invite-added">
                <FaDiscord className="h-5 w-5" aria-hidden="true" />
                {t("community.join")}
              </a>
              <Link prefetch={false} href="/commands" className={outlineButton}>
                {tl("browseCommands")}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
