import type { Interaction, VoiceState } from "discord.js";
import { getRedis } from "../../shared/services/redis";
import { LISTEN_XP_DAILY_CAP } from "./logic";

/**
 * Whether somebody is behind an account that sits in a voice channel. An
 * account left there with music on, all night or all week, would top every
 * ranking without anybody listening. So minutes count for a while after the
 * last sign of the person: joining or changing channel, their own mute, deafen,
 * camera or screen share, a button or command, or the web player.
 */

/** As long as a day's listening XP lasts, so nobody at the keyboard loses any. */
export const IDLE_AFTER_MS = LISTEN_XP_DAILY_CAP * 60_000;
const SIGN_KEY_TTL_S = 7 * 86_400;

const signKey = (userId: string) => `levels:seen:${userId}`;

/** Notes a sign of the person. Never throws: at worst their minutes stop until the next one. */
export async function noteSign(userId: string, now = Date.now()): Promise<void> {
  await getRedis()
    .set(signKey(userId), String(now), "EX", SIGN_KEY_TTL_S)
    .catch((error: Error) => console.warn("[Levels] sign of life not stored:", error.message));
}

/** The person did something themselves (a moderator's mute or a new voice session says nothing of them). */
export function actedInVoice(before: VoiceState, after: VoiceState): boolean {
  if (!after.channelId || after.member?.user.bot) return false;
  return (
    before.channelId !== after.channelId ||
    before.selfMute !== after.selfMute ||
    before.selfDeaf !== after.selfDeaf ||
    before.selfVideo !== after.selfVideo ||
    before.streaming !== after.streaming
  );
}

export function onVoiceState(before: VoiceState, after: VoiceState): void {
  if (actedInVoice(before, after)) void noteSign(after.id);
}

export function onInteraction(interaction: Interaction): void {
  void noteSign(interaction.user.id);
}

/**
 * Those of `userIds` with a recent sign. Someone never seen (already in the
 * channel when this bot started) counts from now on. The reading keeps the
 * sign's key alive, so sitting there until it expires does not start over.
 */
export async function present(userIds: string[], now: number): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const p = getRedis().pipeline();
  for (const id of userIds) {
    p.set(signKey(id), String(now), "EX", SIGN_KEY_TTL_S, "NX");
    p.get(signKey(id));
    p.expire(signKey(id), SIGN_KEY_TTL_S);
  }
  const results = (await p.exec()) ?? [];
  return new Set(userIds.filter((_, i) => now - Number(results[i * 3 + 1]?.[1] ?? 0) < IDLE_AFTER_MS));
}
