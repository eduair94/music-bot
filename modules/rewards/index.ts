import type { Client } from "discord.js";
import { defineModule } from "../../interfaces/Module";
import { DatabaseService } from "../../services/database";
import { DiscordPlayerService } from "../../services/discordPlayer";
import { GuildSettingsService } from "../../services/guildSettings";
import { onActivity } from "../../structs/activityEvents";
import { registerComponentHandler } from "../../structs/componentRouter";
import { leaderboard, registerLeaderboard } from "../../structs/leaderboards";
import pass from "./commands/pass";
import { announceEarned } from "./services/announce";
import { handleRewardsComponent } from "./services/components";
import { type Earned, recordMinute, recordRequest, weekRankOf, weekTop } from "./services/progress";
import { NAMESPACE } from "./services/views";

/**
 * The Pass: music tasks (daily, weekly, events), badges, card skins and the
 * week's ranking, all fed by listening. Rules in shared/rewards.ts, reads in
 * shared/rewardsRead.ts (the dashboard's /pass shows the same).
 */

let started = false;
let counting = false;

/** Says it in the server the music plays in, unless the server turned the module off. */
async function tell(guildId: string, earned: Earned[]): Promise<void> {
  if (!earned.length) return;
  const settings = await GuildSettingsService.getInstance().getSettings(guildId).catch(() => null);
  // Unknown settings stay quiet too: the server may have turned the Pass off.
  if (!settings || settings.disabledModules?.includes("rewards")) return;
  const queue = DiscordPlayerService.getInstance().getPlayer()?.nodes.get(guildId);
  if (queue) await announceEarned(queue, earned);
}

function countListening(client: Client): void {
  const usernameOf = (userId: string) => client.users.cache.get(userId)?.username ?? "";
  onActivity("listenMinute", async (minute) => {
    if (DatabaseService.getInstance().isReady()) await tell(minute.guildId, await recordMinute(minute, usernameOf));
  });
  onActivity("songRequested", async ({ userId, guildId }) => {
    if (!DatabaseService.getInstance().isReady()) return;
    const earned = await recordRequest({ userId, guildId, username: usernameOf(userId) }, Date.now());
    if (earned) await tell(guildId, [earned]);
  });
}

export default defineModule({
  commands: [pass],
  setup() {
    if (started) return;
    started = true;
    registerComponentHandler(NAMESPACE, handleRewardsComponent, "rewards");
    if (!leaderboard("week")) {
      registerLeaderboard({
        id: "week",
        nameKey: "rewards.board.name",
        emoji: "🎟️",
        unitKey: "rewards.board.unit",
        top: (guildId, limit) => weekTop(guildId, limit),
        rankOf: (guildId, userId) => weekRankOf(guildId, userId)
      });
    }
  },
  // Every instance: each person's minute reaches exactly one bot, whichever played it.
  everyInstance({ client }) {
    if (counting) return;
    counting = true;
    countListening(client);
  }
});
