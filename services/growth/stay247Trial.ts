import { GuildAcquisition } from "../../models/GuildAcquisition";
import { isLinked } from "../../utils/instance";
import { DatabaseService } from "../database";

/**
 * New servers get 24/7 free for their first day. In the first sessions of
 * 12-04..12-10, 3 of 16 new servers tried /247 within 12 minutes and met the
 * Founder offer; one removed the bot two minutes later. The day counts from
 * the bot's first join: a server that removed and re-added it has
 * `rejoins > 0` and no trial, so re-inviting does not renew it.
 */
export const STAY247_TRIAL_MS = 24 * 60 * 60 * 1000;

export interface Stay247Trial {
  endsAt: Date;
  active: boolean;
}

/** The trial of a server from its acquisition record, or null when it never had one. */
export function trialOf(acquisition: { joinedAt?: Date | null; rejoins?: number | null } | null, now: number = Date.now()): Stay247Trial | null {
  if (!acquisition?.joinedAt || (acquisition.rejoins ?? 0) > 0) return null;
  const endsAt = new Date(+new Date(acquisition.joinedAt) + STAY247_TRIAL_MS);
  return { endsAt, active: +endsAt > now };
}

/**
 * Whether 24/7 was turned on during the server's free first day, so the
 * notice when it goes off says the day ended (not that a member lost a perk).
 */
export function enabledInTrial(trial: Stay247Trial | null, enabledAt: Date | null | undefined): boolean {
  return Boolean(trial && enabledAt && +new Date(enabledAt) < +trial.endsAt);
}

/**
 * The 24/7 trial of `guildId`, read from Mongo. Null when the server has none,
 * on a private bot (24/7 is already included there), or when the database is
 * not reachable (the paid check still applies then).
 */
export async function stay247Trial(guildId: string, now: number = Date.now()): Promise<Stay247Trial | null> {
  if (isLinked || !DatabaseService.getInstance().isReady()) return null;
  try {
    const acquisition = await GuildAcquisition.findOne({ guildId }, { _id: 0, joinedAt: 1, rejoins: 1 }).lean();
    return trialOf(acquisition, now);
  } catch (error) {
    console.error("[24/7] Trial lookup failed:", (error as Error)?.message ?? error);
    return null;
  }
}
