import "server-only";

import { getPlanStatus } from "../components/fest/account/plan";

/**
 * Whether the member has the Founder `more_playlists` perk, as the bot reads
 * it (utils/premiumCheck.ts): any paid Patreon membership or a live
 * support-server boost; a vote does not unlock it. False when the records
 * can't be read, so the free limit applies.
 */
export async function hasMorePlaylists(discordId: string): Promise<boolean> {
  const plan = await getPlanStatus(discordId);
  return Boolean(plan?.patreon || plan?.booster);
}
