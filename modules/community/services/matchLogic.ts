import type { ArtistMinutes, Genre } from "../../../services/levels/logic";

/**
 * /match: how alike two members' music is, from what they listened to and
 * asked for in this server over the last 30 days. Pure.
 *
 * The score is plain overlap, so it can be explained in one line:
 *  - artist overlap = the share of listening the two have in common: each
 *    person's minutes become shares of their own total, and for every artist
 *    the smaller of the two shares counts (sum over artists of min(a, b)).
 *    Same artists in the same proportions = 100 %, nothing in common = 0 %.
 *  - genre overlap = the same sum over genres (services/levels/genres.ts).
 *    Two pop fans with different favourite artists still have a lot in common.
 *  - score = the mean of the two when both have known genres, otherwise the
 *    artist overlap alone.
 */

/** Minutes (listened + requested) each member needs before a score means anything. */
export const MIN_TASTE_MINUTES = 15;

export interface Weighted {
  key: string;
  minutes: number;
}

/** Histogram intersection of two weight lists, 0..1. */
export function overlap(a: readonly Weighted[], b: readonly Weighted[]): number {
  const total = (list: readonly Weighted[]) => list.reduce((s, x) => s + Math.max(0, x.minutes), 0);
  const ta = total(a);
  const tb = total(b);
  if (ta <= 0 || tb <= 0) return 0;
  const shareB = new Map<string, number>();
  for (const x of b) if (x.minutes > 0) shareB.set(x.key, (shareB.get(x.key) ?? 0) + x.minutes / tb);
  const shareA = new Map<string, number>();
  for (const x of a) if (x.minutes > 0) shareA.set(x.key, (shareA.get(x.key) ?? 0) + x.minutes / ta);
  let sum = 0;
  for (const [key, share] of shareA) sum += Math.min(share, shareB.get(key) ?? 0);
  return Math.min(1, sum);
}

export interface SharedArtist {
  key: string;
  name: string;
  /** Minutes each spent on it. */
  a: number;
  b: number;
  /** min of the two shares: how much this artist adds to the overlap. */
  weight: number;
}

/** Artists both members listen to, the ones that add most to the overlap first. */
export function sharedArtists(a: readonly ArtistMinutes[], b: readonly ArtistMinutes[]): SharedArtist[] {
  const ta = a.reduce((s, x) => s + x.minutes, 0);
  const tb = b.reduce((s, x) => s + x.minutes, 0);
  if (ta <= 0 || tb <= 0) return [];
  const byKey = new Map(b.map((x) => [x.key, x]));
  const out: SharedArtist[] = [];
  for (const x of a) {
    const y = byKey.get(x.key);
    if (!y || x.minutes <= 0 || y.minutes <= 0) continue;
    out.push({ key: x.key, name: x.name, a: x.minutes, b: y.minutes, weight: Math.min(x.minutes / ta, y.minutes / tb) });
  }
  return out.sort((p, q) => q.weight - p.weight || p.key.localeCompare(q.key));
}

export interface Compatibility {
  /** 0..100 */
  score: number;
  /** 0..1 */
  artistOverlap: number;
  /** 0..1, or null when either member has no known genre. */
  genreOverlap: number | null;
  shared: SharedArtist[];
}

export function compatibility(input: {
  a: readonly ArtistMinutes[];
  b: readonly ArtistMinutes[];
  genresA?: ReadonlyArray<{ genre: Genre; minutes: number }>;
  genresB?: ReadonlyArray<{ genre: Genre; minutes: number }>;
}): Compatibility {
  const artistOverlap = overlap(input.a, input.b);
  const ga = (input.genresA ?? []).map((g) => ({ key: g.genre, minutes: g.minutes }));
  const gb = (input.genresB ?? []).map((g) => ({ key: g.genre, minutes: g.minutes }));
  const genreOverlap = ga.length && gb.length ? overlap(ga, gb) : null;
  const blended = genreOverlap === null ? artistOverlap : (artistOverlap + genreOverlap) / 2;
  return { score: Math.round(blended * 100), artistOverlap, genreOverlap, shared: sharedArtists(input.a, input.b) };
}

export type Verdict = "none" | "low" | "some" | "good" | "great" | "twins";

/** The verdict line's band for a score. */
export function verdictFor(score: number): Verdict {
  if (score >= 90) return "twins";
  if (score >= 70) return "great";
  if (score >= 45) return "good";
  if (score >= 25) return "some";
  if (score > 0) return "low";
  return "none";
}

/** A 10-cell text meter for the score ("▰▰▰▱▱▱▱▱▱▱"). */
export function meter(score: number, cells = 10): string {
  const full = Math.max(0, Math.min(cells, Math.round((score / 100) * cells)));
  return "▰".repeat(full) + "▱".repeat(cells - full);
}

/** Genres both members listen to, by the smaller of their two shares. */
export function sharedGenres(
  a: ReadonlyArray<{ genre: Genre; minutes: number }>,
  b: ReadonlyArray<{ genre: Genre; minutes: number }>,
  limit = 3
): Genre[] {
  const shares = (list: ReadonlyArray<{ genre: Genre; minutes: number }>) => {
    const total = list.reduce((s, g) => s + g.minutes, 0) || 1;
    return new Map(list.map((g) => [g.genre, g.minutes / total]));
  };
  const sa = shares(a);
  const sb = shares(b);
  return [...sa]
    .filter(([genre]) => sb.has(genre))
    .map(([genre, share]) => ({ genre, weight: Math.min(share, sb.get(genre) ?? 0) }))
    .sort((x, y) => y.weight - x.weight || x.genre.localeCompare(y.genre))
    .slice(0, limit)
    .map((x) => x.genre);
}

/** Songs both members asked for (maps keyed by playsLogic.songKey), the ones both played most first. */
export function sharedSongs<T extends { title: string; plays: number }>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>, limit = 3): T[] {
  const out: Array<{ song: T; both: number }> = [];
  for (const [key, song] of a) {
    const other = b.get(key);
    if (other) out.push({ song, both: Math.min(song.plays, other.plays) });
  }
  return out
    .sort((x, y) => y.both - x.both || x.song.title.localeCompare(y.song.title))
    .slice(0, limit)
    .map((x) => x.song);
}
