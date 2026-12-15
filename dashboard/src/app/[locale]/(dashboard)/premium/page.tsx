import { auth } from "@/auth";
import { PageHead } from "@/components/fest/account/PageHead";
import { getPlanStatus, hoursLeft, type PlanStatus } from "@/components/fest/account/plan";
import { PremiumPass } from "@/components/fest/account/PremiumPass";
import { btn } from "@/components/fest/account/styles";
import { ArrowUpRight } from "lucide-react";
import type { Locale } from "@/i18n/locales";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  FOUNDER_PRICE_USD,
  FOUNDER_SPOTS,
  PATREON_URL,
  SUPPORT_INVITE_URL,
  TOPGG_VOTE_URL,
} from "../../../../../../shared/links";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account.premium" });
  return { title: t("title") };
}

/**
 * Only perks the bot actually enforces (utils/premiumCheck.ts, utils/playFlow.ts,
 * utils/queueOrder.ts, shared/queueLimits.ts, services/collectionLimits.ts,
 * services/boosters.ts). PRODUCT.md: never claim unlimited playlists; bitrate stays off this list.
 * Copy: account.premium.perks.<id>.title / .body.
 */
const PERKS = ["always", "priorityQueue", "biggerQueue", "fullLength", "everyServer", "role"] as const;

/** Copy: account.premium.steps.<id>. */
const STEPS = ["join", "connect", "check"] as const;

export default async function PremiumPage() {
  const session = await auth();
  const plan = session?.user?.discordId ? await getPlanStatus(session.user.discordId) : null;
  const patron = Boolean(plan?.patreon);
  const t = await getTranslations("account.premium");
  const format = await getFormatter();
  const price = format.number(FOUNDER_PRICE_USD, { style: "currency", currency: "USD", minimumFractionDigits: 0 });
  const code = (chunks: React.ReactNode) => <code className="[font-family:inherit] font-semibold text-ink">{chunks}</code>;

  const statusLine = (p: PlanStatus | null): string => {
    if (!p) return t("status.anonymous", { price });
    if (p.patreon?.founder) return t("status.founder");
    if (p.patreon) return p.patreon.tierTitle ? t("status.patronTier", { tier: p.patreon.tierTitle }) : t("status.patron");
    if (p.booster) return t("status.booster");
    if (p.voteUntil) return t("status.vote", { hours: hoursLeft(p.voteUntil) });
    return t("status.free");
  };

  return (
    <>
      <PageHead title={t("title")} status={statusLine(plan)} />

      <div className="grid gap-x-10 px-4 pb-24 sm:px-6 lg:grid-cols-12">
        {/* The pass hangs from the page's rule. */}
        <div className="mx-auto w-full max-w-[15rem] sm:max-w-[19rem] lg:col-span-5 lg:max-w-none xl:col-span-4 xl:col-start-2">
          <div className="lg:sticky lg:top-16">
            <PremiumPass price={price} spots={FOUNDER_SPOTS} />
          </div>
        </div>

        <div className="min-w-0 pt-10 lg:col-span-7 lg:pt-14 xl:col-span-6">
          <h2 className="bill text-[40px]">{t("perksTitle")}</h2>
          <ul className="mt-5 max-w-[46rem] border-b border-rule">
            {PERKS.map((id) => (
              <li key={id} className="grid gap-1 border-t border-rule py-4 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-6">
                <h3 className="text-[16px] font-semibold text-ink">{t(`perks.${id}.title`)}</h3>
                <p className="text-[15px] leading-relaxed text-ink-2">{t(`perks.${id}.body`)}</p>
              </li>
            ))}
          </ul>
          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
            <a href={PATREON_URL} target="_blank" rel="noreferrer" className={btn("ink", "lg")}>
              {patron ? t("manage") : t("become")} <ArrowUpRight size={16} aria-hidden />
            </a>
            <p className="text-[13px] text-ink-3">{t("billing", { price })}</p>
          </div>

          <h2 className="bill mt-20 text-[40px]">{t("freeTitle")}</h2>
          <div className="mt-5 grid max-w-[46rem] border-t-2 border-ink sm:grid-cols-2">
            <section className="py-5 sm:pr-6">
              <h3 className="bill text-[28px]">{t("vote.title")}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{t("vote.body")}</p>
              <a href={TOPGG_VOTE_URL} target="_blank" rel="noreferrer" className={btn("outline", "md", "mt-4")}>
                {t("vote.cta")} <ArrowUpRight size={15} aria-hidden />
              </a>
            </section>
            <section className="border-t border-rule py-5 sm:border-l sm:border-t-0 sm:pl-6">
              <h3 className="bill text-[28px]">{t("boost.title")}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{t("boost.body")}</p>
              <a href={SUPPORT_INVITE_URL} target="_blank" rel="noreferrer" className={btn("outline", "md", "mt-4")}>
                {t("boost.cta")} <ArrowUpRight size={15} aria-hidden />
              </a>
            </section>
          </div>

          <h2 className="bill mt-20 text-[40px]">{t("howTitle")}</h2>
          <ol className="mt-5 max-w-[62ch] space-y-4">
            {STEPS.map((id, i) => (
              <li key={id} className="flex gap-4 text-[15px] leading-relaxed text-ink-2">
                <span className="clock mt-px flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-ink text-[15px] text-ink">
                  {i + 1}
                </span>
                <span>{t.rich(`steps.${id}`, { code })}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </>
  );
}
