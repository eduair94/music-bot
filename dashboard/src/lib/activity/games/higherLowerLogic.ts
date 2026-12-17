/**
 * Higher or Lower on Spotify's daily charts: each round shows a song with its
 * streams yesterday and asks whether the next song had more or fewer. The
 * next song becomes the known one of the round after, like the party game.
 * Pure: the chart rows come from lib/activity/sources.ts.
 */
import { shuffle, type Rng } from "../../../../../shared/guessLogic";
import type { BuiltMatch } from "../engine";
import { HIGHER, LOWER, type RoundQuestion, type RoundReveal } from "../types";

export interface ChartSong {
  title: string;
  artist: string;
  /** Spotify cover (640 px), or null. */
  cover: string | null;
  streams: number;
}

/** Two songs closer than this (relative) would be a coin toss, not a question. */
export const MIN_GAP = 0.04;

/** Chart rows' 300 px covers → the 640 px version of the same image (as the bot's charts do). */
function largeCover(url: unknown): string | null {
  return typeof url === "string" && url ? url.replace("ab67616d00001e02", "ab67616d0000b273") : null;
}

/** Spotify data API top_200_tracks rows → songs with a stream count, chart order. */
export function parseChartRows(rows: unknown): ChartSong[] {
  if (!Array.isArray(rows)) return [];
  const songs: Array<ChartSong & { rank: number }> = [];
  for (const row of rows) {
    const meta = row?.trackMetadata;
    const entry = row?.chartEntryData;
    const streams = Number(entry?.rankingMetric?.value);
    if (!meta?.trackName || entry?.rankingMetric?.type !== "STREAMS" || !Number.isFinite(streams) || streams <= 0) continue;
    const artist = (meta.artists ?? [])
      .map((a: { name?: string }) => a?.name)
      .filter(Boolean)
      .join(", ");
    if (!artist) continue;
    songs.push({ title: String(meta.trackName), artist, cover: largeCover(meta.displayImageUri), streams, rank: Number(entry.currentRank) || 999 });
  }
  return songs.sort((a, b) => a.rank - b.rank).map(({ rank: _rank, ...song }) => song);
}

function farEnough(a: ChartSong, b: ChartSong): boolean {
  const high = Math.max(a.streams, b.streams);
  return high > 0 && Math.abs(a.streams - b.streams) / high >= MIN_GAP;
}

/**
 * A chain of `rounds + 1` different songs where each neighbour differs by at
 * least MIN_GAP, or null when the chart is too small or too flat.
 */
export function pickChain(songs: ChartSong[], rounds: number, rng: Rng = Math.random): ChartSong[] | null {
  const want = rounds + 1;
  if (songs.length < want) return null;
  // A few shuffles: a greedy walk can corner itself on a flat stretch of the chart.
  for (let attempt = 0; attempt < 6; attempt++) {
    const order = shuffle(songs, rng);
    const chain = [order[0]];
    const used = new Set([order[0]]);
    while (chain.length < want) {
      const last = chain[chain.length - 1];
      const next = order.find((song) => !used.has(song) && farEnough(last, song));
      if (!next) break;
      chain.push(next);
      used.add(next);
    }
    if (chain.length === want) return chain;
  }
  return null;
}

/** The rounds of a match. `cover` turns a CDN image into a URL the Activity may load. */
export function buildHigherLower(
  songs: ChartSong[],
  p: { rounds: number; market: string },
  cover: (url: string | null) => string | null,
  rng: Rng = Math.random,
): BuiltMatch | null {
  const chain = pickChain(songs, p.rounds, rng);
  if (!chain) return null;
  const questions: RoundQuestion[] = [];
  const reveals: RoundReveal[] = [];
  const correct: number[] = [];
  for (let i = 0; i < p.rounds; i++) {
    const a = chain[i];
    const b = chain[i + 1];
    const answer = b.streams > a.streams ? HIGHER : LOWER;
    questions.push({
      kind: "higherlower",
      market: p.market,
      a: { title: a.title, artist: a.artist, cover: cover(a.cover), streams: a.streams },
      b: { title: b.title, artist: b.artist, cover: cover(b.cover) },
    });
    reveals.push({ kind: "higherlower", correct: answer, streams: b.streams });
    correct.push(answer);
  }
  return { questions, secret: { correct, reveals } };
}
