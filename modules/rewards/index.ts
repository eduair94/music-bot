import type { Client } from "discord.js";
import { defineModule } from "../../interfaces/Module";
import { DatabaseService } from "../../services/database";
import { DiscordPlayerService } from "../../services/discordPlayer";
import { GuildSettingsService } from "../../services/guildSettings";
import { PlayerPanelService } from "../../services/playerPanel";
import { onActivity } from "../../structs/activityEvents";
import { registerComponentHandler } from "../../structs/componentRouter";
import { registerListenerNews } from "../../structs/listenerNews";
import { leaderboard, registerLeaderboard } from "../../structs/leaderboards";
import pass from "./commands/pass";
import { announceEarned } from "./services/announce";
import { handleRewardsComponent } from "./services/components";
import { noteEarned, sessionNews } from "./services/news";
import { type Earned, recordMinute, recordRequest, weekRankOf, weekTop } from "./services/progress";
import { NAMESPACE } from "./services/views";

/**
 * The Pass: music tasks (daily, weekly, events), badges, card skins and the
 * week's ranking, all fed by listening. Rules in shared/rewards.ts, reads in
 * shared/rewardsRead.ts (the dashboard's /pass shows the same).
 */

let started = false;
let counting = false;

/** Whether this server's listening counts for the Pass: not while it has the module off, nor while nobody knows. */
async function countsIn(guildId: string): Promise<boolean> {
  if (!DatabaseService.getInstance().isReady()) return false;
  const settings = await GuildSettingsService.getInstance().getSettings(guildId).catch(() => null);
  return Boolean(settings && !settings.disabledModules?.includes("rewards"));
}

/** Says it in the server the music plays in: on the player card, and in a post when it is a badge or a level. */
async function tell(guildId: string, earned: Earned[]): Promise<void> {
  if (!earned.length) return;
  const queue = DiscordPlayerService.getInstance().getPlayer()?.nodes.get(guildId);
  if (!queue) return;
  noteEarned(guildId, earned);
  PlayerPanelService.getInstance().refresh(queue);
  await announceEarned(queue, earned);
}

function countListening(client: Client): void {
  const usernameOf = (userId: string) => client.users.cache.get(userId)?.username ?? "";
  onActivity("listenMinute", async (minute) => {
    if (await countsIn(minute.guildId)) await tell(minute.guildId, await recordMinute(minute, usernameOf));
  });
  onActivity("songRequested", async ({ userId, guildId }) => {
    if (!(await countsIn(guildId))) return;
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
    registerListenerNews(sessionNews);
    countListening(client);
  }
});
