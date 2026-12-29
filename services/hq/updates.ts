import { ContainerBuilder, MessageFlags } from "discord.js";
import { SITE_URL } from "../../shared/links";
import { getRedis } from "../../shared/services/redis";
import { HQ_ACCENT, type HqContext } from "./context";
import { type SiteUpdate, updateLine, updatesToPost } from "./logic";
import { siteJson } from "./site";

/**
 * #changelog: the small improvements between releases, from the list /changelog
 * shows (dashboard/src/data/updates.ts). No ping and no crosspost: servers that
 * follow the channel only get releases. What was posted is kept in Redis, so a
 * post a moderator removed stays removed; if Redis lost it all, the channel's
 * own posts tell.
 */
const POSTED_KEY = "hq:updates:posted";

export async function postUpdates(hq: HqContext, now = Date.now()): Promise<number> {
  const channel = hq.channel("changelog");
  if (!channel) return 0;
  const body = await siteJson<{ updates?: SiteUpdate[] }>("/api/public/updates");
  if (!Array.isArray(body?.updates)) return 0;
  const posted = await getRedis().smembers(POSTED_KEY);
  const texts: string[] = [];
  if (!posted.length) {
    const recent = await channel.messages.fetch({ limit: 50, cache: false });
    for (const m of recent.values()) if (m.author.id === hq.client.user!.id) texts.push(JSON.stringify(m.components.map((c) => c.toJSON())));
  }
  const fresh = updatesToPost(body.updates, posted, texts, now);
  if (!fresh.length) return 0;

  const container = new ContainerBuilder()
    .setAccentColor(HQ_ACCENT)
    .addTextDisplayComponents((t) => t.setContent("### 🛠️ Bypass just got better"))
    .addTextDisplayComponents((t) => t.setContent(fresh.map(updateLine).join("\n")))
    .addTextDisplayComponents((t) => t.setContent(`-# <t:${Math.floor(now / 1000)}:D> · Everything we ship: ${SITE_URL}/changelog`));
  // Written down first: a lost write after the post would post the same lines again.
  const ids = fresh.map((u) => u.id);
  await getRedis().sadd(POSTED_KEY, ...ids);
  try {
    await channel.send({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  } catch (error) {
    await getRedis().srem(POSTED_KEY, ...ids);
    throw error;
  }
  console.log(`[HQ] Posted ${fresh.length} improvement(s) in #changelog`);
  return fresh.length;
}
