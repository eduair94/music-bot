import { ChannelType } from "discord.js";
import { YOUTUBE_CHANNEL_ID } from "../../shared/links";
import { getRedis } from "../../shared/services/redis";
import type { HqContext } from "./context";
import { parseFeed, videosToPost } from "./logic";

/**
 * #videos: every video of the Bypass YouTube channel, from its public feed
 * (no key, no quota). What was posted is kept in Redis, so a post a moderator
 * removed stays removed, and read from the channel too, in case Redis lost it.
 */

const POSTED_KEY = "hq:videos:posted";

const FEED = `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`;
const TIMEOUT_MS = 10_000;
/** Older than this, a video is posted without pinging anyone (the first run posts the back catalogue). */
const NEWS_MS = 2 * 86_400_000;

export async function postVideos(hq: HqContext, now = Date.now()): Promise<number> {
  const channel = hq.channel("videos");
  if (!channel) return 0;
  const response = await fetch(FEED, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  // YouTube's feeds answer 404 and 500 for minutes at a time: the next round asks again.
  if (!response.ok) return 0;
  const feed = parseFeed(await response.text());
  if (!feed.length) return 0;

  // The feed holds 15 videos at most, so 100 messages always reach back far enough.
  const recent = await channel.messages.fetch({ limit: 100, cache: false });
  const posted = [...recent.values()].filter((m) => m.author.id === hq.client.user!.id).map((m) => m.content);
  posted.push(...(await getRedis().smembers(POSTED_KEY)));
  const updates = hq.role("Updates");
  let count = 0;
  for (const video of videosToPost(feed, posted)) {
    const ping = updates && now - video.publishedAt < NEWS_MS ? updates : null;
    // The bare link on its own line is what makes Discord show the player.
    const message = await channel.send({
      content: `### 🎬 ${video.title}\nhttps://www.youtube.com/watch?v=${video.id}${ping ? `\n-# <@&${ping.id}>` : ""}`,
      allowedMentions: { roles: ping ? [ping.id] : [] }
    });
    await getRedis().sadd(POSTED_KEY, video.id);
    if (channel.type === ChannelType.GuildAnnouncement) await message.crosspost().catch(() => undefined);
    await message.react("🔥").catch(() => undefined);
    count++;
    console.log(`[HQ] Posted video ${video.id}`);
  }
  return count;
}
