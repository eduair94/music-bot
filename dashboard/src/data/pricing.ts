/**
 * Plans as sold today, read by the landing pricing cards
 * (components/landing/Pricing.tsx) and the site assistant's knowledge
 * (lib/assistant/knowledge.ts), so the card and the assistant say the same.
 *
 * Founder price and spots come from shared/links.ts (the Patreon tier).
 * "Studio" is a waitlist only: nothing to buy yet.
 *
 * Imports are relative (no "@/") so vitest can load this file without aliases.
 */

import { FOUNDER_PRICE_USD, FOUNDER_SPOTS } from "../../../shared/links";
import { LANGUAGE_COUNT, PATREON_URL } from "../lib/site";

export interface PricingTier {
  name: string;
  price: string;
  period?: string;
  description: string;
  features: string[];
  highlighted?: boolean;
  cta: string;
  ctaLink: string;
}

export const PRICING_TIERS: PricingTier[] = [
  {
    name: "Free",
    price: "$0",
    description: "Everything a server needs to press play",
    features: [
      "Play music from YouTube",
      "Queue management",
      "Basic playback controls",
      "Volume control",
      "Lyrics display",
      `${LANGUAGE_COUNT} languages`,
    ],
    cta: "Add to Discord",
    ctaLink: "/invite?ref=site-pricing",
  },
  {
    name: "Founder",
    price: `$${FOUNDER_PRICE_USD}`,
    period: "/month",
    description: `Limited to ${FOUNDER_SPOTS} spots — price locked forever`,
    features: [
      "All Free features",
      "Audio filters (bass boost, nightcore)",
      "24/7 mode — bot stays in channel",
      "Maximum audio quality (256kbps)",
      "No song duration limit",
      "Vote on new features",
      "Exclusive Founder role",
      "Direct support channel",
    ],
    highlighted: true,
    cta: "Become a Founder",
    ctaLink: PATREON_URL,
  },
  {
    name: "Studio",
    price: "$3.50+",
    description: "Future premium tiers",
    features: [
      "Multi-server support",
      "Custom bot instance",
      "Priority support",
      "More features coming",
    ],
    cta: "Join the waitlist",
    ctaLink: PATREON_URL,
  },
];
