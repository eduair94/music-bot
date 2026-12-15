/**
 * The rules of a "vote the next song" round (services/partyVote.ts), kept
 * free of Discord and the player so they can be tested on their own.
 */

/** Songs on the ballot at most: one button each, in one row (Discord fits five; four keep the titles readable). */
export const MAX_CANDIDATES = 4;
/** Songs the round fills in by itself (the queue, then related songs); the last slot waits for a nomination. */
export const FILLED_CANDIDATES = 3;
/** Fewer than this is no choice. */
export const MIN_CANDIDATES = 2;
/** The vote closes this long before the song ends, so the winner is in place before it does. */
export const CLOSE_BEFORE_END_MS = 20_000;
/** A round shorter than this leaves no time to vote: the song is too close to its end. */
export const MIN_OPEN_MS = 15_000;
/** A paused song keeps its vote open, up to this long past the planned close. */
export const MAX_EXTENSION_MS = 10 * 60_000;
/** While the song is paused the round looks again this often. */
export const PAUSED_POLL_MS = 15_000;
/** Live streams have no end: their votes stay open this long (per server, /party mode liveseconds). */
export const LIVE_SECONDS_DEFAULT = 120;
export const LIVE_SECONDS_MIN = 30;
export const LIVE_SECONDS_MAX = 600;
/** Party mode opens rounds only for a crowd. */
export const PARTY_MIN_LISTENERS = 2;

export function clampLiveSeconds(seconds: number | null | undefined): number {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return LIVE_SECONDS_DEFAULT;
  return Math.min(LIVE_SECONDS_MAX, Math.max(LIVE_SECONDS_MIN, Math.round(seconds)));
}

/**
 * How long a round on the current song stays open, in ms; null when the song
 * is too close to its end to vote. A live stream (no duration) gets the
 * server's live time.
 */
export function roundLengthMs(song: { durationMs: number; positionMs: number; liveSeconds: number }): number | null {
  if (!(song.durationMs > 0)) return clampLiveSeconds(song.liveSeconds) * 1000;
  const open = song.durationMs - song.positionMs - CLOSE_BEFORE_END_MS;
  return open >= MIN_OPEN_MS ? open : null;
}

/**
 * When the close timer fires: null to close now, or how long to wait first
 * (the song was paused, or sought back). Never past `hardDeadline`.
 */
export function recheckMs(state: { durationMs: number; positionMs: number; paused: boolean; now: number; hardDeadline: number }): number | null {
  const left = state.hardDeadline - state.now;
  if (!(state.durationMs > 0) || left <= 0) return null;
  if (state.paused) return Math.min(PAUSED_POLL_MS, left);
  const wait = state.durationMs - state.positionMs - CLOSE_BEFORE_END_MS;
  return wait > 1000 ? Math.min(wait, left) : null;
}

/** One vote per member; pressing another song moves it. */
export function castVote(votes: Map<string, number>, userId: string, candidate: number): "new" | "changed" | "same" {
  const previous = votes.get(userId);
  if (previous === candidate) return "same";
  votes.set(userId, candidate);
  return previous === undefined ? "new" : "changed";
}

/** Votes per candidate. With `present`, only members still listening count. */
export function tally(votes: Map<string, number>, candidates: number, present?: (userId: string) => boolean): number[] {
  const counts = new Array<number>(candidates).fill(0);
  for (const [userId, choice] of votes) {
    if (choice < 0 || choice >= candidates) continue;
    if (present && !present(userId)) continue;
    counts[choice]++;
  }
  return counts;
}

/**
 * The winning candidate: most votes, ties to the earlier one (the ballot
 * lists the queue first, in queue order). Candidates no longer available
 * (removed from the queue meanwhile) are passed over. Null without votes.
 */
export function pickWinner(counts: number[], available: boolean[]): number | null {
  let best: number | null = null;
  counts.forEach((count, i) => {
    if (!available[i] || count <= 0) return;
    if (best === null || count > counts[best]) best = i;
  });
  return best;
}

/** Whether party mode opens a round for the song that just started. A looping song has no next song to vote on. */
export function partyShouldOpen(state: {
  enabled: boolean;
  listeners: number;
  guessGame: boolean;
  resumed: boolean;
  roundOpen: boolean;
  looping: boolean;
}): boolean {
  return state.enabled && !state.guessGame && !state.resumed && !state.roundOpen && !state.looping && state.listeners >= PARTY_MIN_LISTENERS;
}
