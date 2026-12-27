import { AttachmentBuilder, type Message } from "discord.js";
import { PlayHistory } from "../../models/PlayHistory";
import { getRedis } from "../../shared/services/redis";
import { daysEndingOn, listeningHours, utcDay } from "../../shared/usage";
import { readActives, readUsageDays, type UsageRedis } from "../../shared/usageRead";
import { DatabaseService } from "../database";
import { renderStatsCard, type StatsCardInput } from "./cards";
import type { HqContext } from "./context";
import { topArtists } from "./logic";

/**
 * #stats: one message with the fleet's last seven full days, redrawn every
 * hour. Totals only; an artist is named when several servers asked for them.
 */

const MARKER = "Bypass, live numbers";
const DAY_MS = 86_400_000;
const AUTHORS_MAX = 500;
const UNKNOWN_MESSAGE = 10008;

export async function readWeek(servers: number, now = Date.now()): Promise<StatsCardInput | null> {
  if (!DatabaseService.getInstance().isReady()) return null;
  const redis = getRedis() as unknown as UsageRedis;
  // Full days only: today would always look like a drop.
  const yesterday = utcDay(now - DAY_MS);
  const [days, actives, authors] = await Promise.all([
    readUsageDays(redis, daysEndingOn(yesterday, 7)),
    readActives(redis, yesterday, 7),
    PlayHistory.aggregate<{ author: string; plays: number; guilds: string[] }>([
      { $match: { playedAt: { $gte: new Date(now - 7 * DAY_MS) }, autoplay: false, requestedBy: { $ne: null } } },
      { $group: { _id: "$author", plays: { $sum: 1 }, guilds: { $addToSet: "$guildId" } } },
      { $sort: { plays: -1 } },
      { $limit: AUTHORS_MAX },
      { $project: { _id: 0, author: "$_id", plays: 1, guilds: 1 } }
    ])
  ]);
  if (!days || !actives) return null;
  const byDate = [...days].sort((a, b) => a.date.localeCompare(b.date));
  return {
    servers,
    listeners: actives.listeners,
    songs: byDate.reduce((sum, d) => sum + d.plays, 0),
    hours: byDate.reduce((sum, d) => sum + d.listeningMinutes, 0) / 60,
    days: byDate.map((d) => ({ date: d.date, hours: listeningHours(d.listeningMinutes) })),
    artists: topArtists(authors)
  };
}

let message: Message | null = null;

export async function updateStats(hq: HqContext, now = Date.now()): Promise<void> {
  const channel = hq.channel("stats");
  if (!channel) return;
  const week = await readWeek(hq.client.guilds.cache.size, now);
  if (!week) return;
  const payload = {
    content: `**${MARKER}** · updated <t:${Math.floor(now / 1000)}:R>`,
    files: [
      new AttachmentBuilder(await renderStatsCard(week), {
        name: "bypass-week.png",
        description: `Bypass this week: ${week.servers} servers, ${week.listeners} listeners, ${week.songs} songs, ${Math.round(week.hours)} hours heard`
      })
    ]
  };
  if (!message) {
    const recent = await channel.messages.fetch({ limit: 20 });
    message = recent.find((m) => m.author.id === hq.client.user!.id && m.content.includes(MARKER)) ?? null;
  }
  // The old picture goes with the edit; a message somebody deleted is posted again.
  if (message) {
    try {
      message = await message.edit({ ...payload, attachments: [] });
      return;
    } catch (error) {
      // Any other failure keeps the message for the next round, or there would be two.
      if (Number((error as { code?: unknown })?.code) !== UNKNOWN_MESSAGE) throw error;
    }
  }
  message = await channel.send(payload);
}
