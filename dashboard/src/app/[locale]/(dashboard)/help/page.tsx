import { PageHead } from "@/components/fest/account/PageHead";
import { btn, textLink } from "@/components/fest/account/styles";
import { Link } from "@/i18n/navigation";
import { ArrowRight, ArrowUpRight, Plus } from "lucide-react";
import type { Locale } from "@/i18n/locales";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SUPPORT_INVITE_URL } from "../../../../../../shared/links";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account.help" });
  return { title: t("title") };
}

/** Copy: account.help.steps.<id>.title / .body. */
const STEPS = ["add", "play", "dashboard"] as const;

/** Slash command → its line at account.help.commands.<key>. */
const COMMANDS = [
  ["/play", "play"],
  ["/queue", "queue"],
  ["/skip", "skip"],
  ["/lyrics", "lyrics"],
  ["/history", "history"],
  ["/collections", "collections"],
  ["/247", "twentyFourSeven"],
  ["/guess", "guess"],
] as const;

/** Dashboard questions first, then the landing FAQ answers that hold for signed-in members (same keys, one copy). */
const DASH_FAQ = ["controls", "notListed", "stages"] as const;
const LANDING_FAQ = ["free", "languages", "patreon", "noAudio"] as const;

const SECTIONS = ["start", "commands", "questions", "support"] as const;

export default async function HelpPage() {
  const t = await getTranslations("account.help");
  const tl = await getTranslations("landing.client.faq.items");
  const faq = [
    ...DASH_FAQ.map((id) => ({ id, question: t(`faq.${id}.question`), answer: t(`faq.${id}.answer`) })),
    ...LANDING_FAQ.map((id) => ({ id, question: tl(`${id}.question`), answer: tl(`${id}.answer`) })),
  ];
  const code = (chunks: React.ReactNode) => <code className="[font-family:inherit] font-semibold text-ink">{chunks}</code>;
  const link = (chunks: React.ReactNode) => (
    <Link href="/servers" className={textLink}>
      {chunks}
    </Link>
  );

  return (
    <>
      <PageHead title={t("title")} status={t("status")} />

      <div className="grid gap-x-10 px-4 pb-24 pt-10 sm:px-6 lg:grid-cols-12">
        <nav aria-label={t("nav")} className="hidden lg:col-span-3 lg:block xl:col-span-2">
          <ul className="sticky top-24 space-y-1 border-l border-rule">
            {SECTIONS.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className="-ml-px block border-l-2 border-transparent py-1 pl-3 text-[14px] font-semibold text-ink-2 transition-colors hover:border-ink hover:text-ink">
                  {t(`sections.${id}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <article className="min-w-0 max-w-[68ch] lg:col-span-9 xl:col-span-7">
          <section id="start" aria-labelledby="start-h" className="scroll-mt-24">
            <h2 id="start-h" className="bill text-[40px]">
              {t("sections.start")}
            </h2>
            <ol className="mt-5 space-y-6">
              {STEPS.map((id, i) => (
                <li key={id} className="flex gap-4">
                  <span className="clock flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-ink text-[17px] text-stock">
                    {i + 1}
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <h3 className="text-[17px] font-semibold">{t(`steps.${id}.title`)}</h3>
                    <p className="mt-1 text-[15px] leading-relaxed text-ink-2">{t.rich(`steps.${id}.body`, { code, link })}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section id="commands" aria-labelledby="commands-h" className="mt-20 scroll-mt-24">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
              <h2 id="commands-h" className="bill text-[40px]">
                {t("commandsTitle")}
              </h2>
              <Link href="/commands" className="flex items-center gap-1.5 pb-1 text-[14px] font-semibold hover:underline">
                {t("everyCommand")} <ArrowRight size={15} aria-hidden />
              </Link>
            </div>
            <dl className="mt-4 border-b border-rule">
              {COMMANDS.map(([name, key]) => (
                <div key={name} className="grid gap-x-6 border-t border-rule py-3 first:border-t-2 first:border-ink sm:grid-cols-[9rem_minmax(0,1fr)]">
                  <dt>
                    <code className="[font-family:inherit] text-[15px] font-semibold text-ink">{name}</code>
                  </dt>
                  <dd className="text-[15px] leading-relaxed text-ink-2">{t(`commands.${key}`)}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section id="questions" aria-labelledby="questions-h" className="mt-20 scroll-mt-24">
            <h2 id="questions-h" className="bill text-[40px]">
              {t("questionsTitle")}
            </h2>
            <div className="mt-4 border-b border-rule">
              {faq.map(({ id, question, answer }) => (
                <details key={id} className="group border-t border-rule first:border-t-2 first:border-ink">
                  <summary className="flex cursor-pointer list-none items-start gap-4 py-4 text-[16px] font-semibold marker:hidden [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1">{question}</span>
                    <Plus size={18} aria-hidden className="mt-0.5 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] group-open:rotate-45" />
                  </summary>
                  <p className="-mt-1 pb-5 pr-8 text-[15px] leading-relaxed text-ink-2">{answer}</p>
                </details>
              ))}
            </div>
          </section>

          <section id="support" aria-labelledby="support-h" className="mt-20 scroll-mt-24">
            <h2 id="support-h" className="bill text-[40px]">
              {t("supportTitle")}
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{t("supportBody")}</p>
            <a href={SUPPORT_INVITE_URL} target="_blank" rel="noreferrer" className={btn("ink", "md", "mt-5")}>
              {t("joinSupport")} <ArrowUpRight size={16} aria-hidden />
            </a>
          </section>
        </article>
      </div>
    </>
  );
}
