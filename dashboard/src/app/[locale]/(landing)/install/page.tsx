/**
 * Installation Guide Page
 *
 * Simple guide for adding the bot to a Discord server
 */

import CommandText from "@/components/landing/CommandText";
import SectionHeader from "@/components/landing/SectionHeader";
import { COMMAND_COUNT, commands, localizeUsage } from "@/data/commands";
import { Link } from "@/i18n/navigation";
import { LOCALE_INFO, type Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { LANGUAGE_COUNT, SITE_URL } from "@/lib/site";
import { Minus } from "lucide-react";
import { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FaDiscord } from "react-icons/fa";
import { INVITE_PERMISSION_LIST, NEVER_REQUESTED } from "../../../../../../shared/invitePermissions";
import { social } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "landing.install.meta" });
  const description = t("description");
  const card = social({ locale, title: t("ogTitle"), description, url: localizedPath(locale, "/install") });
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(locale, "/install"),
    ...card,
    openGraph: { ...card.openGraph, locale: LOCALE_INFO[locale].og },
  };
}

/** Permissions requested by the OAuth invite (/invite), grouped as Discord's screen groups them. */
const PERMISSION_GROUPS = [
  { id: "text", items: INVITE_PERMISSION_LIST.filter((p) => p.scope === "text") },
  { id: "voice", items: INVITE_PERMISSION_LIST.filter((p) => p.scope === "voice") },
] as const;

const ESSENTIAL = ["/play", "/queue", "/skip", "/nowplaying", "/volume", "/shuffle"]
  .map((name) => commands.find((c) => c.name === name))
  .filter((c): c is NonNullable<typeof c> => Boolean(c));

const SETTINGS = [
  { id: "djRole", cmd: "/settings djrole" },
  { id: "volumeLimits", cmd: "/settings volume" },
  { id: "announcements", cmd: "/settings behavior" },
  { id: "restrictedChannels", cmd: "/settings voicechannels" },
  { id: "language", cmd: "/settings language" },
  { id: "queueRules", cmd: "/settings queue" },
] as const;

const subheading = "font-display text-3xl md:text-4xl font-bold tracking-[-0.02em] text-cream text-balance";
const outlineButton =
  "inline-flex h-11 items-center justify-center rounded-lg border border-line-strong px-5 text-sm font-semibold text-cream transition-colors hover:border-amber/60";

/** One step of three: a subgrid of the list's rows, so titles and details line up across steps. */
function Step({
  number,
  srLabel,
  title,
  description,
  children,
}: {
  number: number;
  /** "Step 1: " for screen readers. */
  srLabel: string;
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="row-span-4 grid grid-rows-subgrid gap-y-0 border-t border-line pt-5">
      <p className="font-mono text-sm text-dust tabular-nums" aria-hidden="true">
        {String(number).padStart(2, "0")}
      </p>
      <h3 className="mt-3 font-display text-xl font-semibold text-cream">
        <span className="sr-only">{srLabel}</span>
        {title}
      </h3>
      <p className="mt-2 text-dune leading-relaxed text-pretty">{description}</p>
      <div className="mt-5">{children}</div>
    </li>
  );
}

export default async function InstallationPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const t = await getTranslations("landing.install");
  const tl = await getTranslations("landing");
  // Command descriptions and usage placeholders: the commands catalog's copy.
  const tc = await getTranslations("commandsData.client");
  // Keys come from shared/invitePermissions.ts; every one has copy under landing.install.permissions / never.
  const permission = (key: string, field: "name" | "why") =>
    t(`permissions.${key}.${field}` as Parameters<typeof t>[0]);
  const neverName = (key: string) => t(`never.${key}` as Parameters<typeof t>[0]);
  const step = (number: number) => t("stepSr", { number });
  return (
    <div className="pt-18">
      <section className="pt-16 lg:pt-24" aria-labelledby="install-title">
        <div className="shell">
          <SectionHeader
            as="h1"
            id="install-title"
            title={t("title")}
            lede={t("lede")}
          />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link
              href="/invite?ref=site-install"
              prefetch={false}
              data-track-location="install"
              className="inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot"
            >
              <FaDiscord className="h-5 w-5" aria-hidden="true" />
              {tl("addToDiscord")}
            </Link>
            <Link prefetch={false}
              href="/commands"
              className="inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60"
            >
              {tl("browseCommands")}
            </Link>
          </div>
        </div>
      </section>

      <section className="py-20 lg:py-24" aria-labelledby="steps-title">
        <div className="shell">
          <h2 id="steps-title" className={subheading}>
            {t("stepsTitle")}
          </h2>

          <ol className="mt-10 grid gap-x-8 gap-y-10 lg:grid-cols-3" role="list">
            <Step
              number={1}
              srLabel={step(1)}
              title={t("steps.invite.title")}
              description={t("steps.invite.description")}
            >
              <p className="text-sm text-dust">{t("steps.invite.urlLabel")}</p>
              <code className="mt-1 block break-all font-mono text-sm text-cream/80">{`${SITE_URL}/invite`}</code>
            </Step>

            <Step
              number={2}
              srLabel={step(2)}
              title={t("steps.authorize.title")}
              description={t("steps.authorize.description")}
            >
              <p className="text-sm text-dust">{t("steps.authorize.permissionsLabel")}</p>
              <p className="mt-1 text-sm text-cream/90 leading-relaxed text-pretty">
                {t.rich("steps.authorize.summary", {
                  count: INVITE_PERMISSION_LIST.length,
                  num: (chunks) => <span className="font-mono tabular-nums">{chunks}</span>,
                })}
              </p>
              <a
                href="#permissions"
                className="mt-2 inline-block text-sm text-dune underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber"
              >
                {t("steps.authorize.seeEach")}
              </a>
            </Step>

            <Step
              number={3}
              srLabel={step(3)}
              title={t("steps.play.title")}
              description={t.rich("steps.play.description", {
                play: () => <CommandText>/play</CommandText>,
                nowplaying: () => <CommandText>/nowplaying</CommandText>,
              })}
            >
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-cream/80">
                    <CommandText>/play</CommandText>
                  </dt>
                  <dd className="mt-0.5 text-dune">{t("steps.play.playHint")}</dd>
                </div>
                <div>
                  <dt className="text-cream/80">
                    <CommandText>/help</CommandText>
                  </dt>
                  <dd className="mt-0.5 text-dune">{t("steps.play.helpHint")}</dd>
                </div>
              </dl>
            </Step>
          </ol>
        </div>
      </section>

      <section id="permissions" className="scroll-mt-20 py-20 lg:py-24 border-t border-line" aria-labelledby="permissions-title">
        <div className="shell">
          <h2 id="permissions-title" className={subheading}>
            {t("permissionsTitle")}
          </h2>
          <p className="mt-4 max-w-[38rem] text-lg text-dune leading-relaxed text-pretty">{t("permissionsLede")}</p>

          <div className="mt-10 grid gap-x-8 gap-y-12 lg:grid-cols-12">
            <div className="space-y-10 lg:col-span-8">
              {PERMISSION_GROUPS.map((group) => (
                <div key={group.id}>
                  <h3 className="font-display text-lg font-semibold text-cream">{t(`groups.${group.id}`)}</h3>
                  <dl className="mt-3">
                    {group.items.map((p) => (
                      <div key={p.key} className="grid gap-x-8 gap-y-1 border-t border-line py-3 sm:grid-cols-[15rem_1fr]">
                        <dt className="text-sm font-medium text-cream">{permission(p.key, "name")}</dt>
                        <dd className="text-sm text-dune leading-relaxed text-pretty">{permission(p.key, "why")}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>

            <div className="lg:col-span-4 lg:col-start-9">
              <h3 className="font-display text-lg font-semibold text-cream">{t("neverTitle")}</h3>
              <ul className="mt-3" role="list">
                {NEVER_REQUESTED.map((p) => (
                  <li key={p.key} className="flex items-center gap-2.5 border-t border-line py-3 text-sm text-dune">
                    <Minus className="h-3.5 w-3.5 shrink-0 text-clip" aria-hidden="true" />
                    {neverName(p.key)}
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-sm text-dust leading-relaxed text-pretty">
                {t("neverNote")}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="py-20 lg:py-24 bg-panel/40 border-y border-line" aria-labelledby="essentials-title">
        <div className="shell">
          <h2 id="essentials-title" className={subheading}>
            {t("essentialsTitle")}
          </h2>

          <ul className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3" role="list">
            {ESSENTIAL.map((cmd) => (
              <li key={cmd.name} className="border-t border-line pt-5">
                <p className="text-cream/80">
                  <CommandText>{localizeUsage(cmd.usage, (key) => tc(`args.${key}`))}</CommandText>
                </p>
                <p className="mt-2 text-dune text-pretty">{tc(`commands.${cmd.id}`)}</p>
              </li>
            ))}
          </ul>

          <Link prefetch={false} href="/commands" className={`mt-10 ${outlineButton}`}>
            {t("viewAll", { count: COMMAND_COUNT })}
          </Link>
        </div>
      </section>

      <section className="py-20 lg:py-24" aria-labelledby="settings-title">
        <div className="shell">
          <h2 id="settings-title" className={subheading}>
            {t("settingsTitle")}
          </h2>
          <p className="mt-4 max-w-[38rem] text-lg text-dune leading-relaxed text-pretty">
            {t.rich("settingsLede", { code: (chunks) => <code className="kbd">{chunks}</code> })}
          </p>

          <ul className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3" role="list">
            {SETTINGS.map(({ id, cmd }) => (
              <li key={id} className="border-t border-line pt-5">
                <h3 className="font-display text-lg font-semibold text-cream">{t(`settings.${id}.title`)}</h3>
                <p className="mt-2 text-sm text-dune leading-relaxed text-pretty">
                  {t(`settings.${id}.body`, { count: LANGUAGE_COUNT })}
                </p>
                <p className="mt-3 text-sm text-cream/80">
                  <CommandText>{cmd}</CommandText>
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="py-20 lg:py-24 bg-panel/40 border-t border-line" aria-labelledby="help-title">
        <div className="shell">
          <h2 id="help-title" className={subheading}>
            {t("helpTitle")}
          </h2>
          <p className="mt-4 max-w-[38rem] text-lg text-dune leading-relaxed text-pretty">{t("helpBody")}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/support"
              prefetch={false}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-amber px-5 text-sm font-semibold text-coal transition-colors hover:bg-amber-hot"
            >
              <FaDiscord className="h-4 w-4" aria-hidden="true" />
              {tl("joinSupport")}
            </Link>
            <Link prefetch={false} href="/commands" className={outlineButton}>
              {tl("browseCommands")}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
