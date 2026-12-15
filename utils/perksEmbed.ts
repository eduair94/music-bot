import { EmbedBuilder } from "discord.js";
import { FOUNDER_MAX_COLLECTIONS, MAX_COLLECTION_TRACKS, MAX_COLLECTIONS_PER_USER } from "../shared/collectionLimits";
import { FOUNDER_PRICE_USD, FOUNDER_SPOTS, PATREON_URL } from "../shared/links";
import { DEFAULT_MAX_QUEUE_SIZE, FOUNDER_MAX_QUEUE_SIZE } from "../shared/queueLimits";
import { i18n } from "./i18n";

/**
 * What every server gets, one perk per line. The numbers come from the code
 * that enforces them, so the copy cannot promise more.
 */
export function freePerksText(): string {
  return i18n.__mf("perks.overview.freeList", {
    queue: DEFAULT_MAX_QUEUE_SIZE,
    playlists: MAX_COLLECTIONS_PER_USER,
    songs: MAX_COLLECTION_TRACKS
  });
}

/** What Founder adds (Patreon), one perk per line, numbers from the code that enforces them. */
export function founderPerksText(): string {
  return i18n.__mf("perks.overview.founderList", {
    queue: FOUNDER_MAX_QUEUE_SIZE,
    defaultQueue: DEFAULT_MAX_QUEUE_SIZE,
    playlists: FOUNDER_MAX_COLLECTIONS,
    songs: MAX_COLLECTION_TRACKS
  });
}

/**
 * The two plans Patreon actually sells, rendered for `/perks view`. The old
 * version looped over PREMIUM_TIERS and advertised Pro and Enterprise, which
 * nobody can buy.
 */
export function buildPerksOverview(): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle(i18n.__("perks.overview.title"))
    .setColor(0xf8aa2a)
    .setDescription(
      `${i18n.__mf("perks.overview.intro", { spots: FOUNDER_SPOTS })}\n[${i18n.__("upsell.becomeFounder")}](${PATREON_URL})`
    )
    .addFields(
      {
        name: i18n.__mf("perks.overview.freeName", { price: "$0" }),
        value: freePerksText(),
        inline: true
      },
      {
        name: i18n.__mf("perks.overview.founderName", { price: `$${FOUNDER_PRICE_USD}` }),
        value: founderPerksText(),
        inline: true
      }
    );
}
