/**
 * A first voice connection that never gets ready, asked for again.
 *
 * discord-player waits for a new voice connection to become ready for as long
 * as `connectionTimeout` (120 s) and does nothing while it waits: its own
 * retries only start once a connection has been disconnected. Some
 * connections stay in "signalling" or "connecting" instead (no answer from the
 * voice server, a socket that never finishes the handshake). Prod 12-21: the
 * first /play of 2 of 17 new servers waited 123 s and 201 s and then failed
 * with "The operation was aborted"; their next try, a fresh connection, played
 * in about a second. One of the two servers removed the bot 13 minutes later.
 *
 * So each new connection gets READY_WAIT_MS to become ready. If it has not, the
 * guard asks Discord for the channel again (`rejoin()`, the same thing
 * discord-voip does itself after a voice socket closes), up to MAX_REJOINS
 * times, and the song that was waiting plays as soon as the new connection is
 * ready. A slow connection is reported once (where it was stuck, how many
 * rejoins, how long until ready or `null` if it never got there), so the next
 * run can see whether the retry is what made it play.
 *
 * Only the first wait is guarded: once a connection has been ready, a later
 * drop is the player's own business (it rejoins disconnected connections up to
 * 5 times). A connection that is "disconnected" is left to it too.
 */

/** How long a new connection may take to get ready before it is asked for again. Healthy ones take ~2 s. */
export const READY_WAIT_MS = 15_000;
/** How many times a stuck connection is asked for again before the guard gives up. */
export const MAX_REJOINS = 2;
/** The player's own wait (`connectionTimeout`): a connection not ready by then is reported as never ready. */
export const GIVE_UP_MS = 120_000;
/**
 * discord-voip networking step 2 (UDP handshake): IP discovery sends one packet and never retries, so a
 * connection stuck there never gets ready by itself.
 */
const UDP_HANDSHAKE = 2;

/** A connection that needed more than READY_WAIT_MS: where it was stuck, rejoins sent, time to ready (`null` = never). */
export interface SlowVoice {
  /** The connection's status when it was first found stuck, with the networking step ("connecting:2") when it had one. */
  stuck: string;
  rejoins: number;
  readyMs: number | null;
}

/** The part of a discord-voip VoiceConnection the guard uses. */
export interface GuardedConnection {
  state: { status: string; networking?: unknown };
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

function stuckAt(state: GuardedConnection["state"]): string {
  const code = (state.networking as { state?: { code?: unknown } } | undefined)?.state?.code;
  return typeof code === "number" ? `${state.status}:${code}` : state.status;
}

/**
 * Watch `connection` until it is first ready; ask for it again when it takes
 * longer than READY_WAIT_MS and is not moving. `report` hears of slow
 * connections only. Never throws; safe to call again for the same connection.
 *
 * A rejoin throws away the networking in progress (discord-voip keeps the old
 * one but ignores it until Discord sends a new voice server), so the guard
 * rejoins only a connection that cannot finish by itself: still "signalling"
 * (Discord never answered), at the UDP handshake, or at the same networking
 * step as at the previous check. A connection that is moving gets another
 * READY_WAIT_MS. Each rejoin also counts in discord-voip's `rejoinAttempts`
 * (reset once ready), which the player reads to decide how often to retry a
 * later disconnect: after the guard's rejoins it retries fewer times.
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
  let rejoins = 0;
  let stuck: string | null = null;
  let lastSeen: string | null = null;
  let givingUp = false;
  let done = false;
  let cancel: (() => void) | null = null;

  const finish = (readyMs: number | null) => {
    if (done) return;
    done = true;
    cancel?.();
    cancel = null;
    connection.off?.("stateChange", onState);
    if (stuck !== null) {
      try {
        report({ stuck, rejoins, readyMs });
      } catch (error) {
        console.warn("[voiceReady] could not report a slow voice connection:", error);
      }
    }
  };

  const check = () => {
    cancel = null;
    if (done) return;
    try {
      const status = connection.state.status;
      if (status === "ready") return finish(now() - startedAt);
      if (status === "destroyed") return finish(null);
      const elapsed = now() - startedAt;
      const at = stuckAt(connection.state);
      if (elapsed >= GIVE_UP_MS) {
        if (stuck === null) stuck = at;
        return finish(null);
      }
      if (status === "disconnected") {
        // The player's own retry logic owns a disconnected connection; look again later.
        cancel = schedule(check, Math.min(READY_WAIT_MS, GIVE_UP_MS - elapsed));
        return;
      }
      if (stuck === null) stuck = at;
      const code = (connection.state.networking as { state?: { code?: unknown } } | undefined)?.state?.code;
      const cannotFinish = status === "signalling" || code === UDP_HANDSHAKE || at === lastSeen;
      lastSeen = at;
      if (!givingUp && cannotFinish && rejoins < MAX_REJOINS) {
        console.warn(`[voiceReady] voice connection not ready after ${elapsed} ms (${at}): asking Discord again`);
        const asked = connection.rejoin();
        rejoins++;
        // Refused (the adapter is gone): the connection is now disconnected and the player's retries take over.
        if (!asked) givingUp = true;
      }
      if (rejoins >= MAX_REJOINS) givingUp = true;
      // Keep listening until the player itself gives up, so a late "ready" is still measured.
      const remaining = GIVE_UP_MS - elapsed;
      cancel = schedule(check, givingUp ? remaining : Math.min(READY_WAIT_MS, remaining));
    } catch (error) {
      console.warn("[voiceReady] could not check a voice connection:", error);
      if (stuck === null) stuck = "unknown";
      finish(null);
    }
  };

  function onState(_old: unknown, next: { status: string }) {
    if (next.status === "ready") finish(now() - startedAt);
    else if (next.status === "destroyed") finish(null);
  }

  connection.on("stateChange", onState);
  cancel = schedule(check, READY_WAIT_MS);
}
