import { Client, Events } from "discord.js";

/**
 * Lets a request wait for its member to be in a voice channel the bot can
 * play in: music asked for from outside voice goes on by itself once the
 * member is in a channel (utils/playFlow `awaitVoiceJoin`), and music asked
 * for in a channel the bot may not enter goes on once the member moves to
 * another one or the channel lets the bot in (`awaitOpenChannel`).
 */

/** How a wait ended: the member joined, the time ran out, or a newer request of theirs took its place. */
export type JoinWait = "joined" | "timedOut" | "replaced";

interface Waiter {
  /** When the member sent the request. */
  askedAt: number;
  settle: (outcome: JoinWait) => void;
  /** Whether the request can go on where the member is now; any voice channel will do when left out. */
  ready?: () => boolean;
}

/**
 * The request each member has waiting in a server. One at most: someone
 * told to join a channel often types the command again, and the song must
 * not play twice once they are in.
 */
const waiting = new Map<string, Waiter>();
const keyOf = (guildId: string, userId: string) => `${guildId}:${userId}`;

/**
 * Waits for the member to join a voice channel of the server, `timeoutMs`
 * at most; with `ready`, for one where it says yes. An older request of
 * theirs that was waiting until now stops at once; when it is this one that
 * is older (`askedAt`: an AI list takes a while to write), it does not wait.
 */
export function waitForVoiceJoin(
  guildId: string,
  userId: string,
  timeoutMs: number,
  ready?: () => boolean,
  askedAt = Date.now()
): Promise<JoinWait> {
  return new Promise((resolve) => {
    const key = keyOf(guildId, userId);
    replaceVoiceWait(guildId, userId, askedAt);
    if (waiting.has(key)) return resolve("replaced");

    const waiter: Waiter = {
      askedAt,
      ready,
      settle: (outcome) => {
        clearTimeout(timer);
        if (waiting.get(key) === waiter) waiting.delete(key);
        resolve(outcome);
      }
    };
    const timer = setTimeout(() => waiter.settle("timedOut"), timeoutMs);
    timer.unref?.();
    waiting.set(key, waiter);
  });
}

/**
 * The member asked for music at `askedAt`: an older request of theirs still
 * waiting stops, also when the new one never waits (another bot takes it,
 * or it is refused). An old song must not start once they have asked for
 * another.
 */
export function replaceVoiceWait(guildId: string, userId: string, askedAt: number): void {
  const waiter = waiting.get(keyOf(guildId, userId));
  if (waiter && waiter.askedAt <= askedAt) waiter.settle("replaced");
}

/** The member is in a voice channel now: the request waiting for that goes on. */
export function memberJoinedVoice(guildId: string, userId: string): void {
  const waiter = waiting.get(keyOf(guildId, userId));
  if (waiter && (!waiter.ready || waiter.ready())) waiter.settle("joined");
}

/** What the bot may do in the server's channels changed: requests waiting for a channel to let it in look again. */
export function voiceAccessChanged(guildId: string): void {
  for (const [key, waiter] of [...waiting]) {
    if (key.startsWith(`${guildId}:`) && waiter.ready?.()) waiter.settle("joined");
  }
}

/** Watch the server's voice channels for the members someone is waiting for. */
export function startVoiceJoinWatch(client: Client): void {
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (newState.channelId === oldState.channelId) return;
    if (newState.channelId) memberJoinedVoice(newState.guild.id, newState.id);
    // Someone left: a full channel may have room for the bot now.
    if (oldState.channelId) voiceAccessChanged(newState.guild.id);
  });
  // The three ways a server lets the bot into a channel: the channel's own
  // permissions (a channel that was hidden may arrive as a new one), a role
  // the bot has, and a role given to the bot.
  client.on(Events.ChannelUpdate, (_old, channel) => {
    if (!channel.isDMBased()) voiceAccessChanged(channel.guild.id);
  });
  client.on(Events.ChannelCreate, (channel) => voiceAccessChanged(channel.guild.id));
  client.on(Events.GuildRoleUpdate, (_old, role) => voiceAccessChanged(role.guild.id));
  client.on(Events.GuildMemberUpdate, (_old, member) => {
    if (member.id === client.user?.id) voiceAccessChanged(member.guild.id);
  });
}
