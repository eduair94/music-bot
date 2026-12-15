import { ChatInputCommandInteraction } from "discord.js";
import { PatreonService } from "../services/patreon";
import { PremiumFeature } from "./premiumFeatures";
import { premiumUpsell } from "./upsell";
import { hasActiveVote, isVotePerk } from "../services/votes";
import { isBoosterPerk, isSupportBooster } from "../services/boosters";
import { noteRefusal } from "../services/telemetry/events";
import { isLinked } from "./instance";

export { PREMIUM_FEATURES, type PremiumFeature } from "./premiumFeatures";

/**
 * Which of `features` a member has, from one read of each source: their
 * Patreon membership, then a recent vote and a support-server boost only for
 * what is still missing and could come from them.
 */
export async function premiumFeaturesOf(userId: string, features: readonly PremiumFeature[]): Promise<Set<PremiumFeature>> {
  // A private bot is a paid perk of its owner: everyone it plays for gets the Premium features.
  if (isLinked) return new Set(features);
  const premiumInfo = await PatreonService.getInstance().getPremiumFeatures(userId);
  const has = new Set(features.filter((feature) => premiumInfo.features.includes(feature)));
  const missing = () => features.filter((feature) => !has.has(feature));
  // A recent vote on a listing site unlocks some perks for 12 hours.
  if (missing().some(isVotePerk) && (await hasActiveVote(userId))) missing().filter(isVotePerk).forEach((f) => has.add(f));
  // Boosting the support server unlocks Founder perks while the boost lasts.
  if (missing().some(isBoosterPerk) && (await isSupportBooster(userId))) missing().filter(isBoosterPerk).forEach((f) => has.add(f));
  return has;
}

/**
 * Check if user has a specific premium feature
 */
export async function hasPremiumFeature(userId: string, feature: PremiumFeature): Promise<boolean> {
  return (await premiumFeaturesOf(userId, [feature])).has(feature);
}

/**
 * Check premium and, when the user does not have it, reply with the Founder
 * offer. Returns true if the user has the feature. A refusal is noted on the
 * command event (`premium:<feature>`), so telemetry shows which perks people
 * reach for without having them.
 */
export async function requirePremiumFeature(
  interaction: ChatInputCommandInteraction,
  feature: PremiumFeature
): Promise<boolean> {
  if (await hasPremiumFeature(interaction.user.id, feature)) return true;

  noteRefusal(interaction, `premium:${feature}`);
  if (interaction.deferred || interaction.replied) await interaction.editReply(premiumUpsell(feature) as any);
  else await interaction.reply(premiumUpsell(feature));
  return false;
}

/**
 * Check if user is a premium patron (any tier)
 */
export async function isPremiumUser(userId: string): Promise<boolean> {
  const patreonService = PatreonService.getInstance();
  return patreonService.isPremiumUser(userId);
}

/**
 * Check if user is a Founder tier patron
 */
export async function isFounderUser(userId: string): Promise<boolean> {
  const patreonService = PatreonService.getInstance();
  return patreonService.isFounderUser(userId);
}
