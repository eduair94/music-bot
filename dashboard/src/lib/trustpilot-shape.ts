/**
 * The site's own Trustpilot page as the landing shows it. Pure: the server read
 * (lib/trustpilot.ts) hands the reader's answer here.
 *
 * The latest reviews are shown whatever their stars: choosing the good ones
 * would misrepresent the page, and Trustpilot forbids it.
 */

import { SITE_URL as PUBLIC_SITE_URL } from "../../../shared/links";
import { clampText, cleanQuoteText, QUOTE_MAX } from "./testimonials-shape";

/** Two rows of the landing's three columns. */
export const REVIEWS_SHOWN = 6;
const AUTHOR_MAX = 60;

/** Always the public domain: a preview build has no Trustpilot page of its own. */
export const TRUSTPILOT_DOMAIN = new URL(PUBLIC_SITE_URL).host;

export const TRUSTPILOT = {
  profile: `https://www.trustpilot.com/review/${TRUSTPILOT_DOMAIN}`,
  write: `https://www.trustpilot.com/evaluate/${TRUSTPILOT_DOMAIN}`,
  review: (id: string) => `https://www.trustpilot.com/reviews/${encodeURIComponent(id)}`,
} as const;

export interface TrustpilotReview {
  id: string;
  /** Whole stars, 1 to 5. */
  rating: number;
  /** Null when Trustpilot gives no name. */
  author: string | null;
  /** Null when it only repeats the start of the text. */
  title: string | null;
  text: string;
  publishedAt: string;
  /** Language the review is written in, for `lang`; null when unknown. */
  language: string | null;
}

export interface TrustpilotPage {
  /** Every review the page has, not only the ones listed here. */
  total: number;
  /** TrustScore, 1 to 5 with one decimal; null while there are no reviews. */
  score: number | null;
  reviews: TrustpilotReview[];
}

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw | null => (value && typeof value === "object" ? (value as Raw) : null);

function toReview(value: unknown): TrustpilotReview | null {
  const raw = record(value);
  if (!raw || raw.isPending === true) return null;
  const { id, rating, language } = raw;
  const published = record(raw.dates)?.publishedDate;
  if (typeof id !== "string" || !id) return null;
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  if (typeof published !== "string" || Number.isNaN(Date.parse(published))) return null;

  const title = cleanQuoteText(raw.title);
  const text = cleanQuoteText(raw.text);
  // Trustpilot fills a missing title with the start of the text, cut with "…".
  const repeated = text.startsWith(title.replace(/(…|\.\.\.)$/, "").trimEnd());
  const shown = clampText(text || title, QUOTE_MAX);
  if (!shown) return null;
  return {
    id,
    rating,
    author: clampText(cleanQuoteText(record(raw.consumer)?.displayName), AUTHOR_MAX) || null,
    title: repeated || !text ? null : clampText(title, QUOTE_MAX),
    text: shown,
    publishedAt: new Date(published).toISOString(),
    language: typeof language === "string" && /^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(language) ? language : null,
  };
}

/** Null when the answer is not a Trustpilot page. A review that can't be read is left out, not the whole list. */
export function toTrustpilotPage(body: unknown): TrustpilotPage | null {
  const props = record(record(record(body)?.data)?.pageProps);
  const unit = record(props?.businessUnit);
  const total = unit?.numberOfReviews;
  if (!props || !unit || !Array.isArray(props.reviews) || typeof total !== "number" || !(total >= 0)) return null;

  const reviews = props.reviews.map(toReview).filter((review): review is TrustpilotReview => review !== null);
  const score = unit.trustScore;
  return {
    // Trustpilot's own count can lag behind its list.
    total: Math.max(total, reviews.length),
    score: total > 0 && typeof score === "number" && score >= 1 && score <= 5 ? score : null,
    reviews: reviews.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, REVIEWS_SHOWN),
  };
}
