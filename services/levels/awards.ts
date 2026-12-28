import { connection } from "mongoose";
import { isBadgeId } from "../../shared/rewards";
import { readAccount, type RewardCollection, type RewardDb, skinInUse } from "../../shared/rewardsRead";

/**
 * What the Pass (modules/rewards) puts on the listening card: the chosen skin
 * and the newest badges. Read here, not from the module, because the card is
 * core and also works where modules don't load.
 */

export const rewardDb: RewardDb = (name) => connection.collection(name) as unknown as RewardCollection;

export interface CardAwards {
  skin: string | null;
  /** Newest first. */
  badges: string[];
}

export async function cardAwards(userId: string): Promise<CardAwards> {
  const account = await readAccount(rewardDb, userId);
  const newest = [...(account?.badges ?? [])].reverse();
  return { skin: skinInUse(account), badges: newest.map((b) => b.id).filter(isBadgeId) };
}
