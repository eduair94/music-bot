import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import { BOOSTER_PERK_FEATURES } from "../services/boosters";
import { FOUNDER_PRICE_USD, FOUNDER_SPOTS, PATREON_URL, SUPPORT_INVITE_URL, TOPGG_VOTE_URL } from "../shared/links";
import { i18n } from "./i18n";
import { PremiumFeature, premiumFeatureName } from "./premiumFeatures";

/** Whether a vote unlocks `feature`: 24/7 and quality for 12 h, once the top.gg listing is live. */
function voteUnlocks(feature: PremiumFeature): boolean {
  return Boolean(process.env.TOPGG_TOKEN) && (feature === "stay_24_7" || feature === "max_quality");
}

/** Whether boosting the support server unlocks `feature` while the boost lasts. */
function boostUnlocks(feature: PremiumFeature): boolean {
  return (BOOSTER_PERK_FEATURES as readonly string[]).includes(feature);
}

/** The ways to get `feature`, one link button each: Founder, a free vote, a support-server boost. */
export function premiumOfferRow(feature: PremiumFeature): ActionRowBuilder<ButtonBuilder> {
  const link = (label: string, url: string) => new ButtonBuilder().setLabel(i18n.__(label)).setStyle(ButtonStyle.Link).setURL(url);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(link("upsell.becomeFounder", PATREON_URL));
  if (voteUnlocks(feature)) row.addComponents(link("upsell.voteButton", TOPGG_VOTE_URL));
  if (boostUnlocks(feature)) row.addComponents(link("upsell.boostButton", SUPPORT_INVITE_URL));
  return row;
}

/**
 * One reply for every premium wall: what the user just hit, what Founder
 * costs, and the two steps that turn a pledge into working perks. Before this,
 * each gate wrote its own message with no price, no link and no next step.
 */
export function premiumUpsell(feature: PremiumFeature) {
  const embed = new EmbedBuilder()
    .setTitle(i18n.__mf("upsell.title", { feature: premiumFeatureName(feature) }))
    .setColor(0xf8aa2a)
    .setDescription(i18n.__mf("upsell.description", { price: `$${FOUNDER_PRICE_USD}`, spots: FOUNDER_SPOTS }))
    .addFields({
      name: i18n.__("upsell.afterJoin"),
      value: i18n.__("upsell.afterJoinSteps"),
    });

  if (voteUnlocks(feature)) embed.addFields({ name: i18n.__("upsell.voteTitle"), value: i18n.__("upsell.voteBody") });
  if (boostUnlocks(feature)) embed.addFields({ name: i18n.__("upsell.boostTitle"), value: i18n.__("upsell.boostBody") });

  return { embeds: [embed], components: [premiumOfferRow(feature)], ephemeral: true as const };
}
