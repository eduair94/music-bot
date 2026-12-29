import { ChannelType, type VoiceChannel, type VoiceState } from "discord.js";
import type { HqContext } from "./context";
import { COUNTERS, type CounterStats, counterName, isCounter } from "./logic";
import { siteJson } from "./site";

/**
 * "Bypass Live": voice channels nobody stays in, whose names are the numbers of /status,
 * read from the site so both always say the same. scripts/setupSupportServer.ts
 * creates them; here they are only renamed, and only when the number moved:
 * Discord takes two renames of a channel every 10 minutes.
 */
export async function updateCounters(hq: HqContext): Promise<number> {
  const voice = [...(hq.guild()?.channels.cache.values() ?? [])].filter((c): c is VoiceChannel => c.type === ChannelType.GuildVoice);
  const found = COUNTERS.flatMap((counter) => {
    const channel = voice.find((c) => c.name.startsWith(`${counter.label}:`));
    return channel ? [{ counter, channel }] : [];
  });
  if (!found.length) return 0;
  const stats = await siteJson<CounterStats>("/api/public/stats");
  if (!stats) return 0;
  let renamed = 0;
  for (const { counter, channel } of found) {
    const name = counterName(counter, stats);
    if (!name || name === channel.name) continue;
    await channel.setName(name, "Live numbers");
    renamed++;
  }
  return renamed;
}

/**
 * Counters are for reading, so whoever enters one is sent out. Denying Connect
 * would hide them from new members: Discord only takes channels everyone can
 * enter as default channels of its onboarding.
 */
export async function onCounterVoice(hq: HqContext, after: VoiceState): Promise<void> {
  if (after.guild.id !== hq.guild()?.id || !after.channel || !isCounter(after.channel.name)) return;
  await after.disconnect("Counters are only for reading").catch((error) => console.warn("[HQ] counter not emptied:", (error as Error)?.message ?? error));
}
