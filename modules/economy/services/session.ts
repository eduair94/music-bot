import type { RepliableInteraction } from "discord.js";
import { DatabaseService } from "../../../services/database";
import { withTimeout } from "../../../services/growth/logic";
import { PremiumGuildService } from "../../../services/premiumGuild";
import { i18n } from "../../../utils/i18n";
import { isLinked } from "../../../utils/instance";
import { isPremiumUser } from "../../../utils/premiumCheck";
import type { Rollover } from "./seasonLogic";
import { type Account, touch } from "./accounts";
import { coins, num, tell } from "./ui";

/**
 * The start of every economy action from Discord: the database must be up,
 * the account is opened or read, a finished season is closed (and the
 * person told), and the server learns they play here.
 */

export interface Session {
  account: Account;
  /** Lines to show under the answer. */
  notes: string[];
}

export function rolloverNote(rollover: Rollover): string {
  const month = rollover.ended;
  if (!rollover.tier) return `🏁 ${i18n.__mf("economy.season.endedNoTier", { season: month, points: num(rollover.points) })}`;
  return `🏁 ${i18n.__mf("economy.season.ended", {
    season: month,
    tier: `${rollover.tier.emoji} ${i18n.__(`economy.season.tier.${rollover.tier.id}`)}`,
    coins: coins(rollover.reward.coins),
    chests: rollover.reward.chests
  })}`;
}

export async function begin(interaction: RepliableInteraction): Promise<Session | null> {
  if (!DatabaseService.getInstance().isReady()) {
    await tell(interaction, `⚠️ ${i18n.__("economy.unavailable")}`);
    return null;
  }
  const { account, rollover } = await touch(interaction.user.id, interaction.guildId);
  return { account, notes: rollover ? [rolloverNote(rollover)] : [] };
}

const PREMIUM_TIMEOUT_MS = 2_000;

/**
 * Premium for the economy bonus: a Patreon supporter, a premium server, or
 * anyone a private bot plays for. A slow lookup counts as no bonus.
 */
export async function isPremiumPlayer(userId: string, guildId: string | null): Promise<boolean> {
  if (isLinked) return true;
  const [user, guild] = await Promise.all([
    withTimeout(isPremiumUser(userId).catch(() => false), PREMIUM_TIMEOUT_MS, false),
    guildId ? withTimeout(PremiumGuildService.getInstance().isPremiumGuild(guildId).catch(() => false), PREMIUM_TIMEOUT_MS, false) : false
  ]);
  return user || guild;
}
