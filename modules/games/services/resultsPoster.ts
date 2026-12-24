import { type Client, Events, type GuildTextBasedChannel, MessageFlags, PermissionFlagsBits } from "discord.js";
import { GAME_RESULTS_CHANNEL, type GameResult, RESULT_POST_WINDOW_MS } from "../../../shared/activityGames";
import { getRedisSubscriber, isRedisAvailable } from "../../../shared/services/redis";
import { GuildSettingsService } from "../../../services/guildSettings";
import { localeForGuild } from "../../../utils/guildLocale";
import { runWithLocale } from "../../../utils/i18n";
import { ActivityGame } from "../models";
import { resultCard } from "./resultCard";

/**
 * Posts each finished Activity match's results card in the channel it was
 * played in. The dashboard stores the result and publishes its id on
 * GAME_RESULTS_CHANNEL; a sweep every two minutes posts what a restart or a
 * Redis hiccup missed. A result is claimed (pending → posting) before it is
 * posted, so it is posted once even with several listeners. Primary only.
 */

const SWEEP_MS = 2 * 60 * 1000;
const FIRST_SWEEP_MS = 20 * 1000;
const SWEEP_BATCH = 20;
const MODULE = "games";

type Outcome = { state: "posted"; messageId: string } | { state: "skipped" | "failed"; error: string };

async function sendCard(client: Client, result: GameResult): Promise<Outcome> {
  if (!result.guildId) return { state: "skipped", error: "not in a server" };
  const guild = client.guilds.cache.get(result.guildId);
  if (!guild) return { state: "skipped", error: "bot not in the server" };
  const settings = await GuildSettingsService.getInstance().getSettings(guild.id);
  if (settings.disabledModules?.includes(MODULE)) return { state: "skipped", error: "module turned off" };

  const channel = await client.channels.fetch(result.channelId).catch(() => null);
  if (!channel || channel.isDMBased() || !channel.isTextBased() || !("guild" in channel)) {
    return { state: "failed", error: "channel not found or not a text channel" };
  }
  const text = channel as GuildTextBasedChannel;
  const me = guild.members.me;
  const sendPermission = text.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  if (!me || !text.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, sendPermission])) {
    return { state: "failed", error: "missing View Channel or Send Messages" };
  }

  const locale = await localeForGuild(guild);
  const message = await runWithLocale(locale, () =>
    text.send({
      components: [resultCard(result, locale)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] }
    })
  );
  return { state: "posted", messageId: message.id };
}

/** Claim a pending result and post it. Never throws. */
export async function postResult(client: Client, matchId: string, now = new Date()): Promise<void> {
  try {
    const claimed = await ActivityGame.findOneAndUpdate(
      { matchId, "post.state": "pending", finishedAt: { $gte: new Date(now.getTime() - RESULT_POST_WINDOW_MS) } },
      { $set: { "post.state": "posting", "post.at": now } },
      { returnDocument: "after" }
    ).lean<GameResult>();
    if (!claimed) return;

    let outcome: Outcome;
    try {
      outcome = await sendCard(client, claimed);
    } catch (error) {
      outcome = { state: "failed", error: String((error as Error)?.message ?? error).slice(0, 200) };
    }
    const post =
      outcome.state === "posted"
        ? { state: "posted", messageId: outcome.messageId, error: null, at: new Date() }
        : { state: outcome.state, messageId: null, error: outcome.error, at: new Date() };
    await ActivityGame.updateOne({ matchId }, { $set: { post } });
    if (outcome.state === "failed") console.warn(`[Games] Results of ${matchId} not posted: ${outcome.error}`);
  } catch (error) {
    console.warn(`[Games] Posting results of ${matchId} failed:`, (error as Error)?.message ?? error);
  }
}

/** Post every pending result of the last hour (oldest first). */
export async function sweepPendingResults(client: Client, now = new Date()): Promise<void> {
  try {
    const pending = await ActivityGame.find(
      { "post.state": "pending", finishedAt: { $gte: new Date(now.getTime() - RESULT_POST_WINDOW_MS) } },
      { _id: 0, matchId: 1 }
    )
      .sort({ finishedAt: 1 })
      .limit(SWEEP_BATCH)
      .lean<Pick<GameResult, "matchId">[]>();
    for (const { matchId } of pending) await postResult(client, matchId, now);
  } catch (error) {
    console.warn("[Games] Results sweep failed:", (error as Error)?.message ?? error);
  }
}

/** The id in a GAME_RESULTS_CHANNEL message, or null. */
export function resultIdOf(message: string): string | null {
  try {
    const id = (JSON.parse(message) as { id?: unknown }).id;
    return typeof id === "string" && /^[\w-]{8,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

async function listen(client: Client): Promise<void> {
  if (!(await isRedisAvailable())) {
    console.warn("[Games] Redis unavailable: results are posted by the sweep only");
    return;
  }
  const subscriber = getRedisSubscriber();
  subscriber.on("message", (channel: string, message: string) => {
    if (channel !== GAME_RESULTS_CHANNEL) return;
    const id = resultIdOf(message);
    if (id) void postResult(client, id);
  });
  await subscriber.subscribe(GAME_RESULTS_CHANNEL);
  console.log(`[Games] Listening for Activity results on ${GAME_RESULTS_CHANNEL}`);
}

/** Start posting results once the client is ready (setup runs before login). */
export function startResultsPoster(client: Client): void {
  const start = () => {
    void listen(client).catch((error) =>
      console.warn("[Games] Results listener failed:", (error as Error)?.message ?? error)
    );
    setTimeout(() => void sweepPendingResults(client), FIRST_SWEEP_MS).unref();
    setInterval(() => void sweepPendingResults(client), SWEEP_MS).unref();
  };
  if (client.isReady()) start();
  else client.once(Events.ClientReady, start);
}
