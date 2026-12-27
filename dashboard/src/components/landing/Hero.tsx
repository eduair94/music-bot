import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { FaDiscord, FaVolumeUp } from "react-icons/fa";

const STEPS = ["add", "join", "play"] as const;

/** The signs' printed block arrow: heavier than an icon-font arrow, like painted wayfinding. */
function SignArrow({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path d="M17 4h14v22h11L24 45 6 26h11z" fill="currentColor" />
    </svg>
  );
}

/** Each sign's pictogram: what the visitor will actually see in Discord at that step. */
function StepIcon({ step }: { step: (typeof STEPS)[number] }) {
  if (step === "add") return <FaDiscord className="h-12 w-12 md:h-[4.5rem] md:w-[4.5rem]" aria-hidden="true" />;
  if (step === "join") return <FaVolumeUp className="h-11 w-11 md:h-16 md:w-16" aria-hidden="true" />;
  return (
    <span
      aria-hidden="true"
      className="relative inline-flex h-11 items-center rounded-[6px] bg-ink px-4 font-mono text-xl font-semibold text-stock md:h-14 md:px-5 md:text-[1.75rem]"
    >
      /play
      {/* Speech tail: the chip is a message typed into the chat. */}
      <span className="absolute -bottom-1.5 left-4 h-3 w-3 rotate-45 bg-ink" />
    </span>
  );
}

/**
 * The gate: one printed banner says the offer, the blurple button is the
 * turnstile, three numbered signs walk a visitor from add to music. All three
 * signs carry Bypass's stage colour: they are the steps to its first song.
 */
export default function Hero() {
  const t = useTranslations("landing.gate");
  return (
    <section id="hero" aria-labelledby="hero-title" className="pb-10 pt-8 lg:pb-12 lg:pt-7">
      <div className="shell-wide text-center">
        <h1 id="hero-title" className="bill ink-print mx-auto text-[clamp(2.75rem,6.8vw,6.5rem)] text-balance">
          {t("title")}
        </h1>
        <p className="mx-auto mt-3 max-w-[54rem] text-lg leading-snug text-ink text-balance sm:text-[1.75rem]">{t("lede")}</p>

        <div className="mt-6 flex flex-col items-center gap-3">
          <Link
            href="/invite?ref=site-hero"
            prefetch={false}
            data-track-location="hero"
            className="group inline-flex min-h-16 w-full max-w-[34rem] items-center justify-center gap-3 rounded-[6px] bg-blurple px-3 py-1.5 text-white transition-colors hover:bg-blurple-deep sm:min-h-[5.25rem] sm:w-auto sm:gap-5 sm:px-12 lg:max-w-none"
          >
            <FaDiscord className="h-9 w-9 shrink-0 sm:h-11 sm:w-11" aria-hidden="true" />
            <span className="h-9 w-px bg-white/60 sm:h-11" aria-hidden="true" />
            {/* Two lines where the longer languages do not fit in one; a wide screen gives the button the room. */}
            <span className="bill-cta min-w-0 text-balance text-start text-[1.625rem] sm:text-[2.375rem] lg:whitespace-nowrap">{t("cta")}</span>
          </Link>
          <Link
            href="/commands"
            prefetch={false}
            className="inline-flex min-h-11 items-center text-[17px] font-medium text-ink underline decoration-1 underline-offset-[5px] hover:decoration-2"
          >
            {t("seeCommands")}
          </Link>
        </div>

        <ol className="mx-auto mt-8 grid gap-4 text-start md:grid-cols-3 md:gap-6 lg:gap-8">
          {STEPS.map((step, i) => (
            <li key={step} className="gate-sign relative border-2 border-ink" style={{ "--i": i } as React.CSSProperties}>
              <span className="gate-rule absolute -inset-x-0.5 -top-0.5 h-2.5 bg-stage-1" aria-hidden="true" />
              <div className="flex items-center gap-4 px-4 pb-4 pt-6 md:block md:px-6 md:pb-5 md:pt-7">
                <div className="flex items-center gap-4 md:gap-5">
                  <span className="bill ink-print shrink-0 text-[64px] leading-[0.8] md:text-[clamp(5rem,7vw,6.75rem)]" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="h-14 w-0.5 shrink-0 bg-ink md:h-24" aria-hidden="true" />
                  <p className="bill text-[26px] leading-[0.95] md:text-[clamp(2rem,3.2vw,2.9rem)]">
                    <span className="sr-only">{t("stepLabel", { n: i + 1 })} </span>
                    {step === "add" ? (
                      // Visitors click this sign expecting the invite (Clarity dead clicks 12-14 and 12-20): all of it is the link.
                      // The ink mask stays on the words: on the paragraph it would clip the link to them.
                      <Link
                        href="/invite?ref=site-gate-step"
                        prefetch={false}
                        data-track-location="gate-step"
                        className="decoration-2 underline-offset-[6px] after:absolute after:inset-0 after:z-[1] hover:underline"
                      >
                        <span className="ink-print block">{t(`steps.${step}`)}</span>
                      </Link>
                    ) : (
                      <span className="ink-print block">{t(`steps.${step}`)}</span>
                    )}
                  </p>
                </div>
                <div className="ink-print ms-auto flex flex-col items-center gap-3 md:mt-3 md:gap-3">
                  <StepIcon step={step} />
                  <SignArrow className="gate-arrow hidden h-14 w-14 md:block" />
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
