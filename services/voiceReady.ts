/**
 * A first voice connection that never gets ready, made ready.
 *
 * discord-player waits for a new voice connection to become ready for as long
 * as `connectionTimeout` (120 s) and does nothing while it waits: its own
 * retries only start once a connection has been disconnected. Some
 * connections never get there (prod 12-21: the first /play of 2 of 17 new
 * servers waited 123 s and 201 s and then failed; the next try, a fresh join,
 * played in about a second, and one of the two had removed the bot by then).
 *
 * Where they hang is the UDP handshake ("connecting:2"): discord-voip asks the
 * voice server for our address with ONE datagram and never repeats it, so one
 * lost packet is a connection that waits for ever. Two remedies, in order:
 *
 * 1. Send that datagram again every CHECK_MS. The library is still listening
 *    for the answer, so the handshake simply goes on.
 * 2. If that does not help, a fresh join: leave the channel and join it again,
 *    what a member does by hand. Asking for the channel we are already in
 *    (`rejoin()` alone, tried on 12-21) does nothing: Discord sends no new
 *    voice server for it, and the library, "signalling" again, ignores the old
 *    handshake even if it completes (prod 12-22: 2 of 2 stayed at
 *    "signalling:2" until the 120 s ran out).
 *
 * The song that was waiting plays as soon as the connection is ready. A
 * connection that needed help, or was slow, is reported once: where it was
 * stuck, what was tried, how long until ready (`null` if it never got there).
 *
 * discord-player deletes the queue when it sees the bot leave its channel, so
 * the leave of a fresh join has to be hidden from it: see `keepQueueOnFreshJoin`.
 *
 * Only the first wait is guarded: once a connection has been ready, a later
 * drop is the player's own business (it rejoins disconnected connections up to
 * 5 times). A connection that is "disconnected" is left to it too.
 */

/** How often a connection that is not ready is looked at. Healthy ones take under 2 s. */
export const CHECK_MS = 2_000;
/** How long the UDP handshake (one round trip) may take, its datagram repeated, before a fresh join. */
export const UDP_STUCK_MS = 5_000;
/** How long any other step may last before a fresh join, and how long a connection may take before it counts as slow. */
export const STEP_STUCK_MS = 15_000;
/** Between leaving and joining again: long enough for Discord to have put the bot out. */
export const LEAVE_MS = 500;
/** How many fresh joins a connection gets before the guard only watches it. */
export const MAX_REJOINS = 3;
/** The player's own wait (`connectionTimeout`): a connection not ready by then is reported as never ready. */
export const GIVE_UP_MS = 120_000;
/** How long the bot's own leave may take to come back from Discord and still be recognised as ours. */
const LEAVE_ECHO_MS = 10_000;
/** discord-voip networking step 2, UdpHandshaking. */
const UDP_HANDSHAKE = 2;

/** A connection that needed help or more than STEP_STUCK_MS. */
export interface SlowVoice {
  /** The connection's status when it was first found stuck, with the networking step ("connecting:2") when it had one. */
  stuck: string;
  /** Handshake datagrams sent again. */
  resends: number;
  /** Fresh joins (leave + join). */
  rejoins: number;
  /** Time to ready (`null` = never). */
  readyMs: number | null;
}

/** The parts of discord-voip's networking the guard reads while the UDP handshake is on. */
interface NetworkingLike {
  on?(event: "error", listener: () => void): unknown;
  removeAllListeners?(event: "error" | "close" | "stateChange"): unknown;
  state?: { code?: unknown; udp?: { send(buffer: Buffer): void }; connectionData?: { ssrc?: number } };
}

/** The part of a discord-voip VoiceConnection the guard uses. */
export interface GuardedConnection {
  state: { status: string; networking?: unknown; adapter?: { sendPayload(payload: unknown): boolean } };
  joinConfig: { guildId: string; selfDeaf?: boolean; selfMute?: boolean };
  on(event: "stateChange", listener: (oldState: unknown, newState: { status: string }) => void): unknown;
  off?(event: "stateChange", listener: (oldState: unknown, newState: { status: string }) => void): unknown;
  rejoin(): boolean;
}

export interface GuardDeps {
  now?: () => number;
  /** Runs `fn` after `ms`; returns a function that cancels it. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

const guarded = new WeakSet<object>();
/** Servers whose bot is leaving only to join again, and until when that leave is still ours. */
const leaving = new Map<string, number>();

function networkingOf(connection: GuardedConnection): NetworkingLike | undefined {
  return connection.state.networking as NetworkingLike | undefined;
}

function stuckAt(connection: GuardedConnection): string {
  const code = networkingOf(connection)?.state?.code;
  return typeof code === "number" ? `${connection.state.status}:${code}` : connection.state.status;
}

/** Discord's IP discovery request, as discord-voip builds it: type 1, length 70, our ssrc, 66 empty bytes. */
export function discoveryPacket(ssrc: number): Buffer {
  const packet = Buffer.alloc(74);
  packet.writeUInt16BE(1, 0);
  packet.writeUInt16BE(70, 2);
  packet.writeUInt32BE(ssrc, 4);
  return packet;
}

/** Ask the voice server for our address again. False when the connection has no UDP socket to ask with. */
function resendDiscovery(connection: GuardedConnection): boolean {
  const state = networkingOf(connection)?.state;
  const ssrc = state?.connectionData?.ssrc;
  if (!state?.udp || typeof ssrc !== "number") return false;
  state.udp.send(discoveryPacket(ssrc));
  return true;
}

/**
 * Give up a handshake before leaving the channel under it. Nothing it still
 * does may reach the connection: turning ready (the answer came as we left)
 * would cancel the join that has to follow, closing would start a join of its
 * own, and its error the player takes for the end of the session.
 */
function abandon(networking: NetworkingLike | undefined): void {
  for (const event of ["error", "close", "stateChange"] as const) networking?.removeAllListeners?.(event);
  networking?.on?.("error", () => undefined);
}

/** The gateway message that takes the bot out of voice in the connection's server. */
function leavePayload({ guildId, selfDeaf, selfMute }: GuardedConnection["joinConfig"]) {
  return { op: 4, d: { guild_id: guildId, channel_id: null, self_deaf: Boolean(selfDeaf), self_mute: Boolean(selfMute) } };
}

/** Is the bot out of voice in this server only to join again? True from the leave until Discord shows it in a channel. */
export function isLeavingToRejoin(guildId: string, now: () => number = Date.now): boolean {
  const until = leaving.get(guildId);
  return until !== undefined && now() <= until;
}

/** The parts of the player `keepQueueOnFreshJoin` uses. */
export interface VoiceStatePlayer {
  events: { on(event: "voiceStateUpdate", listener: (queue: unknown, oldState: VoiceStateLike, newState: VoiceStateLike) => void): unknown };
  lockVoiceStateHandler(): void;
  unlockVoiceStateHandler(): void;
}
interface VoiceStateLike {
  id: string;
  channelId: string | null;
  guild: { id: string; client: { user?: { id: string } | null } };
}

/**
 * Keep the queue when the bot leaves voice only to join again.
 *
 * discord-player hands every voice state change to the listeners of its
 * `voiceStateUpdate` event and then, if its handler is "locked", to its own
 * handler as well, which deletes the queue when the bot left. The two run one
 * after the other in the same call, so the lock can be decided per change:
 * open for the leave of a fresh join, closed (the player's handler runs, as
 * if nobody listened) for everything else.
 */
export function keepQueueOnFreshJoin(player: VoiceStatePlayer, now: () => number = Date.now): void {
  player.lockVoiceStateHandler();
  player.events.on("voiceStateUpdate", (_queue, oldState, newState) => {
    const guildId = newState.guild.id;
    const own = newState.id === newState.guild.client.user?.id;
    // In a channel again: the next leave is somebody else's doing.
    if (own && newState.channelId) leaving.delete(guildId);
    if (own && oldState.channelId && !newState.channelId && isLeavingToRejoin(guildId, now)) player.unlockVoiceStateHandler();
    else player.lockVoiceStateHandler();
  });
}

/**
 * Watch `connection` until it is first ready and help it when it hangs.
 * `report` hears of connections that needed help or took longer than
 * STEP_STUCK_MS. Never throws; safe to call again for the same connection.
 *
 * A fresh join throws away the progress made, so it is only for a connection
 * that has not moved to another step for UDP_STUCK_MS / STEP_STUCK_MS. Each
 * one also counts in discord-voip's `rejoinAttempts` (reset once ready), which
 * the player reads to decide how often to retry a later disconnect.
 */
export function guardVoiceReady(connection: GuardedConnection, report: (slow: SlowVoice) => void, deps: GuardDeps = {}): void {
  if (!connection || guarded.has(connection) || connection.state?.status === "ready") return;
  guarded.add(connection);
  const now = deps.now ?? Date.now;
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      const timer = setTimeout(fn, ms);
      timer.unref?.();
      return () => clearTimeout(timer);
    });

  const startedAt = now();
  let resends = 0;
  let rejoins = 0;
  let stuck: string | null = null;
  let step = stuckAt(connection);
  let stepSince = startedAt;
  let done = false;
  let cancel: (() => void) | null = null;

  const finish = (readyMs: number | null) => {
    if (done) return;
    done = true;
    cancel?.();
    cancel = null;
    connection.off?.("stateChange", onState);
    if (rejoins > 0) leaving.delete(connection.joinConfig.guildId);
    if (stuck === null) return;
    try {
      report({ stuck, resends, rejoins, readyMs });
    } catch (error) {
      console.warn("[voiceReady] could not report a slow voice connection:", error);
    }
  };

  const next = () => {
    if (!done) cancel = schedule(check, CHECK_MS);
  };

  const freshJoin = (at: string, elapsed: number) => {
    const { guildId } = connection.joinConfig;
    // Refused = the gateway is down: nothing was left, so keep what there is and try again later.
    if (!connection.state.adapter?.sendPayload(leavePayload(connection.joinConfig))) {
      stepSince = now();
      return next();
    }
    leaving.set(guildId, now() + LEAVE_ECHO_MS);
    abandon(networkingOf(connection));
    console.warn(`[voiceReady] voice connection not ready after ${elapsed} ms (${at}): leaving and joining again`);
    rejoins++;
    cancel = schedule(() => {
      cancel = null;
      if (done) return;
      try {
        connection.rejoin();
      } catch (error) {
        console.warn("[voiceReady] could not join again:", error);
      }
      step = stuckAt(connection);
      stepSince = now();
      next();
    }, LEAVE_MS);
  };

  /** Note a move to another step: the time spent on the old one no longer counts. */
  const follow = () => {
    const at = stuckAt(connection);
    if (at === step) return;
    step = at;
    stepSince = now();
  };

  const check = () => {
    cancel = null;
    if (done) return;
    try {
      const { status } = connection.state;
      const elapsed = now() - startedAt;
      if (status === "ready") return finish(elapsed);
      if (status === "destroyed") return finish(null);
      follow();
      const at = step;
      if (elapsed >= STEP_STUCK_MS) stuck ??= at;
      if (elapsed >= GIVE_UP_MS) return finish(null);
      // The player's own retry logic owns a disconnected connection.
      if (status === "disconnected") return next();
      const inHandshake = status === "connecting" && networkingOf(connection)?.state?.code === UDP_HANDSHAKE;
      if (rejoins < MAX_REJOINS && now() - stepSince >= (inHandshake ? UDP_STUCK_MS : STEP_STUCK_MS)) {
        stuck ??= at;
        return freshJoin(at, elapsed);
      }
      if (inHandshake && resendDiscovery(connection)) {
        stuck ??= at;
        resends++;
      }
      next();
    } catch (error) {
      console.warn("[voiceReady] could not check a voice connection:", error);
      stuck ??= "unknown";
      finish(null);
    }
  };

  function onState(_old: unknown, state: { status: string }) {
    if (state.status === "ready") finish(now() - startedAt);
    else if (state.status === "destroyed") finish(null);
    else follow();
  }

  connection.on("stateChange", onState);
  next();
}
