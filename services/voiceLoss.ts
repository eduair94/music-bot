import type { VoiceLossCause } from "../shared/types";

/**
 * Why the bot left a voice channel nobody told it to leave.
 *
 * discord-player reports one "disconnect" for every way the bot can lose its
 * voice channel without a command: a member right-clicked it and chose
 * Disconnect, the channel was deleted, the voice connection failed for good,
 * or the bot was removed from the server. The song's stop record says only
 * "disconnect", so a server that threw the bot out of voice looked the same
 * as a network failure (12 such stops in 7 servers over 21 days, two of them
 * followed by the bot being removed). This module tells them apart and the
 * player records the answer as a `voice_lost` guild event.
 *
 * How:
 * - the voice connection's own failures are noted as they happen (watchVoiceConnection):
 *   Discord closes the voice socket with 4014 when the bot is disconnected from the
 *   channel, and with other codes (or an adapter/endpoint loss) when the connection
 *   breaks, after which the player tries to rejoin up to 5 times before giving up;
 * - the verdict waits a moment (SETTLE_MS) for the server or channel removal to
 *   arrive, since the voice state change can come first.
 */

/** Voice socket close code for "disconnected from the channel" (by a member, a deleted channel, a removal). */
export const KICKED_CLOSE_CODE = 4014;
/** How far back a broken connection still explains a disconnect: the player's rejoins take up to 75 s in all. */
export const DROP_WINDOW_MS = 120_000;
/** How long to wait before judging, so a server or channel removal that arrives late is seen. */
export const SETTLE_MS = 3_000;
/** discord-voip's VoiceConnectionDisconnectReason.Manual: the bot's own leave, not a loss. */
const MANUAL_REASON = 3;

/** The last time a server's voice connection broke, and Discord's close code when it gave one. */
export interface VoiceDrop {
  at: number;
  closeCode?: number;
}

export function voiceLossCause(p: { inGuild: boolean; channelExists: boolean; drop?: VoiceDrop; now: number }): VoiceLossCause {
  if (!p.inGuild) return "removed";
  if (!p.channelExists) return "channelDeleted";
  const recentDrop = p.drop && p.now - p.drop.at <= DROP_WINDOW_MS;
  if (recentDrop && p.drop!.closeCode !== KICKED_CLOSE_CODE) return "connectionLost";
  return "member";
}

/** The part of a voice connection this module listens to. */
export interface VoiceConnectionLike {
  on(event: "stateChange", listener: (oldState: unknown, newState: { status: string; reason?: number; closeCode?: number }) => void): unknown;
}

const drops = new Map<string, VoiceDrop>();
const watched = new WeakSet<object>();

/** Note every time `connection` breaks (not the bot's own leaves). Safe to call again for the same connection. */
export function watchVoiceConnection(guildId: string, connection: VoiceConnectionLike | null | undefined, now: () => number = Date.now): void {
  if (!connection || watched.has(connection)) return;
  watched.add(connection);
  connection.on("stateChange", (_old, next) => {
    if (next.status !== "disconnected" || next.reason === MANUAL_REASON) return;
    drops.set(guildId, { at: now(), closeCode: next.closeCode });
  });
}

/** The last break of `guildId`'s connection, forgotten once read. */
export function takeVoiceDrop(guildId: string): VoiceDrop | undefined {
  const drop = drops.get(guildId);
  drops.delete(guildId);
  return drop;
}

/** What judging a loss needs to know about the server once things have settled. */
export interface VoiceLossProbe {
  inGuild(): boolean;
  channelExists(): boolean;
}

/**
 * Judge the loss of `guildId`'s voice channel after SETTLE_MS and hand the
 * cause to `report`.
 */
export function judgeVoiceLoss(
  guildId: string,
  probe: VoiceLossProbe,
  report: (cause: VoiceLossCause) => void,
  deps: { schedule?: (fn: () => void, ms: number) => unknown; now?: () => number } = {}
): void {
  const schedule = deps.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
  const now = deps.now ?? Date.now;
  schedule(() => {
    try {
      report(voiceLossCause({ inGuild: probe.inGuild(), channelExists: probe.channelExists(), drop: takeVoiceDrop(guildId), now: now() }));
    } catch (error) {
      console.warn("[voiceLoss] could not record a lost voice channel:", error);
    }
  }, SETTLE_MS);
}
