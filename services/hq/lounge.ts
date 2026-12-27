import type { TextChannel, VoiceBasedChannel, VoiceState } from "discord.js";
import { DiscordPlayerService } from "../discordPlayer";
import { RADIO_STATIONS, shuffledSeeds, startRadio } from "../radio";
import type { HqContext } from "./context";

/**
 * Music Lounge is never silent for someone who walks in: when a person enters
 * and no bot is there, a genre station starts, as `/radio station` would.
 * They have a few seconds to put on their own song first.
 */

const LOUNGE = /music lounge$/i;
const WAIT_MS = 6_000;
const STATIONS = ["lofi", "chill", "pop", "electronic", "indie"] as const;

/** Someone (not a bot) is in the lounge and nothing plays in the server. */
function needsMusic(channel: VoiceBasedChannel): boolean {
  const members = [...channel.members.values()];
  if (!members.some((m) => !m.user.bot) || members.some((m) => m.user.bot)) return false;
  const queue = DiscordPlayerService.getInstance().getQueue(channel.guild.id);
  return !queue || queue.deleted;
}

let starting = false;

export async function onLoungeVoice(hq: HqContext, before: VoiceState, after: VoiceState): Promise<void> {
  const channel = after.channel;
  if (!channel || channel.guild.id !== hq.guild()?.id || before.channelId === channel.id || !LOUNGE.test(channel.name)) return;
  if (starting || !needsMusic(channel)) return;
  starting = true;
  try {
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    if (!needsMusic(channel)) return;
    const id = STATIONS[Math.floor(Math.random() * STATIONS.length)];
    const [first, ...more] = shuffledSeeds(id);
    // The player card goes to the voice channel's own chat, where the people are.
    const result = await DiscordPlayerService.getInstance().play(channel, first, channel as unknown as TextChannel);
    if (!result) return;
    startRadio(result.queue, { kind: "station", label: id, anchorQueries: more }, result.track, null);
    console.log(`[HQ] Lounge station ${id} ${RADIO_STATIONS[id].emoji} started`);
  } catch (error) {
    console.warn("[HQ] Lounge music failed:", (error as Error)?.message ?? error);
  } finally {
    starting = false;
  }
}
