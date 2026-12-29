import type { GuildQueue, Track } from "discord-player";
import type { RepliableInteraction } from "discord.js";
import type { QueueMetadata } from "../services/discordPlayer";

/** A song asked for that makes no sound this long after its confirmation is said to be loading. */
export const SLOW_START_MS = 5_000;
/** How long the confirmation goes on saying it. */
const SLOW_NOTE_MS = 55_000;

/** The song whose turn came and that has made no sound yet. None once it plays, fails or is stopped. */
export function loadingSong(queue: GuildQueue): Track | null {
  const { openTrack, endedEarly } = (queue.metadata ?? {}) as QueueMetadata;
  const track = queue.deleted ? null : queue.currentTrack;
  return track && openTrack?.track.id !== track.id && endedEarly?.id !== track.id ? track : null;
}

/** What was last put in an interaction's reply. */
const lastAnswer = new WeakMap<RepliableInteraction, unknown>();

/** Every answer to a play request is noted here, so the note below never goes over a later one. */
export function noteAnswer(interaction: RepliableInteraction, payload: unknown): void {
  lastAnswer.set(interaction, payload);
}

const pause = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());

/**
 * "Now playing" with no sound looks broken: when YouTube refuses this server
 * the song comes another way, in about 15 s. The confirmation then says so
 * for as long as the song loads: `show(true)`, and `show(false)` puts back
 * what it said. The player tells nobody about a song stopped before its first
 * sound, so it is asked every second.
 */
export async function noteSlowStart(
  interaction: RepliableInteraction,
  isLoading: () => boolean | Promise<boolean>,
  show: (loading: boolean) => unknown
): Promise<void> {
  let ours = lastAnswer.get(interaction);
  const say = (loading: boolean) => {
    // Another song picked in the same /search answered since: the reply is about that one now.
    if (lastAnswer.get(interaction) !== ours) return;
    void show(loading);
    ours = lastAnswer.get(interaction);
  };

  await pause(SLOW_START_MS);
  if (!(await isLoading())) return;
  say(true);
  const until = Date.now() + SLOW_NOTE_MS;
  do await pause(1000);
  while (Date.now() < until && (await isLoading()));
  say(false);
}
