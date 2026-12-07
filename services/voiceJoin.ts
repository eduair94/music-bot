import { Client, Events } from "discord.js";

/**
 * Lets a request wait for its member to join a voice channel: music asked
 * for from outside voice goes on by itself once the member is in a channel
 * (utils/playFlow `awaitVoiceJoin`).
 */

type Settle = (joined: boolean) => void;

/**
 * The request each member has waiting in a server. One at most: someone
 * told to join a channel often types the command again, and the song must
 * not play twice once they are in.
 */
const waiting = new Map<string, Settle>();
const keyOf = (guildId: string, userId: string) => `${guildId}:${userId}`;

/**
 * Resolves true when the member joins a voice channel of the server, false
 * after `timeoutMs` without (or when a newer request of theirs took its place).
 */
export function waitForVoiceJoin(guildId: string, userId: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const key = keyOf(guildId, userId);
    waiting.get(key)?.(false);

    const settle: Settle = (joined) => {
      clearTimeout(timer);
      if (waiting.get(key) === settle) waiting.delete(key);
      resolve(joined);
    };
    const timer = setTimeout(() => settle(false), timeoutMs);
    timer.unref?.();
    waiting.set(key, settle);
  });
}

/** The member is in a voice channel now: the request waiting for that goes on. */
export function memberJoinedVoice(guildId: string, userId: string): void {
  waiting.get(keyOf(guildId, userId))?.(true);
}

/** Watch the server's voice channels for the members someone is waiting for. */
export function startVoiceJoinWatch(client: Client): void {
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (newState.channelId && newState.channelId !== oldState.channelId) memberJoinedVoice(newState.guild.id, newState.id);
  });
}
