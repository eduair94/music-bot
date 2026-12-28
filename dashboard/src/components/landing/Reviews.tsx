import SectionHeader from "@/components/landing/SectionHeader";
import { TRUSTPILOT, type TrustpilotPage } from "@/lib/trustpilot-shape";
import { Star } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

const primaryButton =
  "inline-flex h-11 items-center justify-center rounded-lg bg-amber px-5 text-sm font-semibold text-coal transition-colors hover:bg-amber-hot";
const outlineButton =
  "inline-flex h-11 items-center justify-center rounded-lg border border-line-strong px-5 text-sm font-semibold text-cream transition-colors hover:border-amber/60";

function Stars({ rating }: { rating: number }) {
  const t = useTranslations("landing.reviews");
  return (
    <span role="img" aria-label={t("stars", { rating })} className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((star) => (
        <Star key={star} className={star <= rating ? "h-4 w-4 fill-ink text-ink" : "h-4 w-4 text-ink-3"} aria-hidden="true" />
      ))}
    </span>
  );
}

/**
 * What people wrote about Bypass on Trustpilot, or the invitation to write
 * while nobody has. The page leaves the section out when the domain has no
 * Trustpilot page: its links would be errors. Deliberately not marked up as
 * Review or AggregateRating (see the landing's structured data).
 * Server component: no client JS.
 */
export default function Reviews({ page }: { page: TrustpilotPage }) {
  const t = useTranslations("landing.reviews");
  const tl = useTranslations("landing");
  const format = useFormatter();
  const { total, score, reviews } = page;
  const summary =
    score === null
      ? t("count", { count: total })
      : t("countWithScore", {
          count: total,
          score: format.number(score, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
        });

  return (
    <section id="reviews" className="section-y border-b border-line" aria-labelledby="reviews-title">
      <div className="shell-wide">
        <SectionHeader
          id="reviews-title"
          title={t("title")}
          lede={total === 0 ? t("empty") : reviews.length > 0 ? `${summary} ${t("latest")}` : summary}
        />

        {reviews.length > 0 ? (
          <ul className="mb-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3" role="list" aria-labelledby="reviews-title">
            {reviews.map((review) => (
              <li key={review.id} className="min-w-0 border-t border-line pt-5 sm:pt-6">
                <figure className="flex h-full flex-col">
                  <Stars rating={review.rating} />
                  <blockquote
                    lang={review.language ?? undefined}
                    dir="auto"
                    className="mt-3 max-w-[40ch] text-[1.0625rem] text-cream leading-relaxed text-pretty wrap-anywhere"
                  >
                    {review.title ? <p className="font-semibold">{review.title}</p> : null}
                    <p>{review.text}</p>
                  </blockquote>
                  <figcaption className="mt-auto flex flex-wrap items-center gap-x-4 pt-3 text-sm text-dune">
                    <span className="min-w-0 wrap-anywhere">
                      <bdi>{review.author ?? t("anonymous")}</bdi>
                      <span aria-hidden="true"> · </span>
                      <span className="sr-only">, </span>
                      <time dateTime={review.publishedAt}>
                        {format.dateTime(new Date(review.publishedAt), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
                      </time>
                    </span>
                    <a
                      href={TRUSTPILOT.review(review.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center font-medium text-cream underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-amber"
                    >
                      {t("read")}
                      <span className="sr-only"> {tl("newTab")}</span>
                    </a>
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row">
          <a href={TRUSTPILOT.write} target="_blank" rel="noopener noreferrer" className={primaryButton}>
            {t("write")}
            <span className="sr-only"> {tl("newTab")}</span>
          </a>
          {total > 0 ? (
            <a href={TRUSTPILOT.profile} target="_blank" rel="noopener noreferrer" className={outlineButton}>
              {t("all")}
              <span className="sr-only"> {tl("newTab")}</span>
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
