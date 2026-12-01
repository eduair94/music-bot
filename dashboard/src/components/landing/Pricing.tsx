import SectionHeader from "@/components/landing/SectionHeader";
import { PRICING_TIERS } from "@/data/pricing";
import { Link } from "@/i18n/navigation";
import { FOUNDER_SPOTS, LANGUAGE_COUNT } from "@/lib/site";
import { useTranslations } from "next-intl";

const ASSURANCES = ["payments", "cancel", "noCard"] as const;

export default function Pricing() {
  const t = useTranslations("landing.pricing");
  // Feature lines are keyed by data/pricing.ts featureIds; ICU values cover the ones that take numbers.
  const feature = (key: string) =>
    t(key as Parameters<typeof t>[0], { count: LANGUAGE_COUNT, spots: FOUNDER_SPOTS });
  return (
    <section id="pricing" className="py-24 lg:py-32" aria-labelledby="pricing-title">
      <div className="shell">
        <SectionHeader id="pricing-title" title={t("title")} lede={t("lede")} />

        {/* On large screens each card is a subgrid of the list's three rows, so
            prices, feature lists and buttons line up across the tiers. */}
        <ul className="grid gap-6 lg:grid-cols-3 lg:grid-rows-[auto_1fr_auto] lg:gap-x-8 lg:gap-y-0" role="list">
          {PRICING_TIERS.map((tier) => {
            const external = tier.ctaLink.startsWith("http");
            // Full-width in the three-up grid; sized to its label when a card spans a tablet row.
            const ctaClass = `flex h-12 w-full md:w-fit md:px-8 lg:w-full items-center justify-center rounded-lg font-semibold transition-colors duration-200 ${
              tier.highlighted
                ? "bg-amber hover:bg-amber-hot text-coal"
                : "border border-line-strong text-cream hover:border-amber/60"
            }`;
            const cta = t(`tiers.${tier.id}.cta`);
            return (
              <li
                key={tier.id}
                className={`flex flex-col rounded-2xl border p-8 lg:row-span-3 lg:grid lg:grid-rows-subgrid ${
                  tier.highlighted ? "border-amber/60 bg-panel-raised" : "border-line bg-panel"
                }`}
              >
                <div className="border-b border-line pb-6">
                  {/* Founder and Studio are plan names and stay as they are; Free is a word. */}
                  <h3 className="font-display text-xl font-semibold text-cream">
                    {tier.id === "free" ? t("tiers.free.name") : tier.name}
                  </h3>
                  <p className="mt-4 flex items-baseline gap-1.5">
                    <span className="font-display text-5xl font-bold tracking-[-0.03em] tabular-nums text-cream">
                      {tier.price}
                    </span>
                    {tier.period && <span className="text-dune">{t("perMonth")}</span>}
                  </p>
                  <p className="mt-2 text-sm text-dune text-pretty">
                    {t(`tiers.${tier.id}.description`, { spots: FOUNDER_SPOTS })}
                  </p>
                </div>

                <ul
                  className="space-y-3 py-6 md:grid md:grid-cols-2 md:gap-x-8 md:gap-y-3 md:space-y-0 lg:block lg:space-y-3"
                  role="list"
                >
                  {tier.featureIds.map((id) => (
                    <li key={id} className="flex items-start gap-3">
                      <svg
                        className={`mt-1 h-4 w-4 shrink-0 ${tier.highlighted ? "text-amber" : "text-dune"}`}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={3}
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                      <span className="text-sm text-cream/90">{feature(`tiers.${tier.id}.features.${id}`)}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-auto pt-2">
                  {external ? (
                    <a href={tier.ctaLink} target="_blank" rel="noopener noreferrer" className={ctaClass}>
                      {cta}
                      <span className="sr-only"> {t("opensPatreon")}</span>
                    </a>
                  ) : (
                    <Link href={tier.ctaLink} prefetch={false} data-track-location="pricing" className={ctaClass}>
                      {cta}
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <p className="mt-8 text-sm text-dust text-pretty">{ASSURANCES.map((key) => t(`assurances.${key}`)).join(" · ")}</p>
      </div>
    </section>
  );
}
