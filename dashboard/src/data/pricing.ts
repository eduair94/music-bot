/**
 * Plans as sold today, read by the landing pricing cards
 * (components/landing/Pricing.tsx) and the site assistant's knowledge
 * (lib/assistant/knowledge.ts), so the card and the assistant say the same.
 *
 * Founder price and spots come from shared/links.ts (the Patreon tier).
 * "Studio" is a waitlist only: nothing to buy yet.
 *
 * The English text here is what the assistant reads. The site renders the
 * translated copy from messages/en/landing.json (landing.pricing.tiers.<id>,
 * features by `featureIds`), which must say the same (pricing.test.ts checks).
 *
 * Imports are relative (no "@/") so vitest can load this file without aliases.
 */

import { FOUNDER_PRICE_USD, FOUNDER_SPOTS } from "../../../shared/links";
import { FOUNDER_MAX_COLLECTIONS } from "../../../shared/collectionLimits";
import { DEFAULT_MAX_QUEUE_SIZE, FOUNDER_MAX_QUEUE_SIZE, PRIORITY_SONGS_WAITING } from "../../../shared/queueLimits";
import { LANGUAGE_COUNT, PATREON_URL } from "../lib/site";

export type PricingTierId = "free" | "founder" | "studio";

export interface PricingTier {
  /** Stable key of the translated copy: landing.pricing.tiers.<id>. */
  id: PricingTierId;
  name: string;
  price: string;
  period?: string;
  description: string;
  features: string[];
  /** Key of each entry of `features`, same order: landing.pricing.tiers.<id>.features.<key>. */
  featureIds: string[];
  highlighted?: boolean;
  cta: string;
  ctaLink: string;
}

/** Feature lines by key; `features` and `featureIds` are both read from these, so they stay in step. */
const FEATURES = {
  free: {
    youtube: "Play music from YouTube, Spotify, SoundCloud and more",
    queue: "Queue management",
    controls: "Basic playback controls",
    volume: "Volume control",
    lyrics: "Lyrics display",
    languages: `${LANGUAGE_COUNT} languages`,
    modules: "Moderation, economy, tickets and the other modules",
  },
  founder: {
    allFree: "All Free features",
    mode247: "24/7 mode — bot stays in channel",
    quality: "Maximum audio quality (256kbps)",
    noLimit: "No song duration limit",
    priorityQueue: `Priority queue — up to ${PRIORITY_SONGS_WAITING} of your songs play before other listeners' waiting songs`,
    bigQueue: `Queue up to ${FOUNDER_MAX_QUEUE_SIZE.toLocaleString("en-US")} songs (on servers whose limit is ${DEFAULT_MAX_QUEUE_SIZE} or more)`,
    playlists: `Up to ${FOUNDER_MAX_COLLECTIONS} saved playlists`,
    vote: "Vote on new features",
    role: "Exclusive Founder role",
    support: "Direct support channel",
  },
  studio: {
    multiServer: "Multi-server support",
    customInstance: "Custom bot instance",
    prioritySupport: "Priority support",
    more: "More features coming",
  },
} satisfies Record<PricingTierId, Record<string, string>>;

function lines(id: PricingTierId): Pick<PricingTier, "features" | "featureIds"> {
  return { features: Object.values(FEATURES[id]), featureIds: Object.keys(FEATURES[id]) };
}

export const PRICING_TIERS: PricingTier[] = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    description: "Everything a server needs to press play",
    ...lines("free"),
    cta: "Add to Discord",
    ctaLink: "/invite?ref=site-pricing",
  },
  {
    id: "founder",
    name: "Founder",
    price: `$${FOUNDER_PRICE_USD}`,
    period: "/month",
    description: `Limited to ${FOUNDER_SPOTS} spots — price locked forever`,
    ...lines("founder"),
    highlighted: true,
    cta: "Become a Founder",
    ctaLink: PATREON_URL,
  },
  {
    id: "studio",
    name: "Studio",
    price: "$3.50+",
    description: "Future premium tiers",
    ...lines("studio"),
    cta: "Join the waitlist",
    ctaLink: PATREON_URL,
  },
];
