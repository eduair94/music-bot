import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import { BOOSTER_PERK_FEATURES } from "../services/boosters";
import { FOUNDER_PRICE_USD, FOUNDER_SPOTS, PATREON_URL, SUPPORT_INVITE_URL, TOPGG_VOTE_URL } from "../shared/links";
import { i18n } from "./i18n";
import { PremiumFeature, premiumFeatureName } from "./premiumFeatures";

const linkButton = (label: string, url: string) => new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
const founderButton = () => linkButton(i18n.__("upsell.becomeFounder"), PATREON_URL);
/** Null until the top.gg listing is wired: a vote gives nothing before that. */
const voteButton = () => (process.env.TOPGG_TOKEN ? linkButton(i18n.__("upsell.voteButton"), TOPGG_VOTE_URL) : null);

/** The two ways to turn 24/7 back on, for the channel notices that it went off. */
function stay247Offer() {
  const vote = voteButton();
  return new ActionRowBuilder<ButtonBuilder>().addComponents(...(vote ? [vote] : []), founderButton());
}

/** The channel notice when the vote or Founder behind 24/7 ran out. */
export function stay247LostNotice() {
  return { content: `🌙 ${i18n.__("stay247.lost")}`, components: [stay247Offer()] };
}

/**
 * The channel notice when a server's free first day of 24/7 ends: what the day
 * gave (`playedSec` of music, said from two hours up).
 */
export function trialOverNotice(playedSec: number) {
  const hours = Math.floor(playedSec / 3600);
  const lines = [`🌙 ${i18n.__("stay247.trialOver")}`];
  if (hours >= 2) lines.unshift(`🎶 ${i18n.__mf("stay247.trialPlayed", { hours })}`);
  return { content: lines.join("\n"), components: [stay247Offer()] };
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

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(founderButton());

  // Vote perks cover 24/7 and quality for 12 h, once the top.gg listing is live.
  const vote = voteButton();
  if (vote && (feature === "stay_24_7" || feature === "max_quality")) {
    embed.addFields({ name: i18n.__("upsell.voteTitle"), value: i18n.__("upsell.voteBody") });
    row.addComponents(vote);
  }

  // Boosting the support server unlocks Founder perks while the boost lasts.
  if ((BOOSTER_PERK_FEATURES as readonly string[]).includes(feature)) {
    embed.addFields({ name: i18n.__("upsell.boostTitle"), value: i18n.__("upsell.boostBody") });
    row.addComponents(linkButton(i18n.__("upsell.boostButton"), SUPPORT_INVITE_URL));
  }

  return { embeds: [embed], components: [row], ephemeral: true as const };
}
