/**
 * Find the YouTube video for a song we know from another service (Spotify,
 * Apple Music, Deezer, imported libraries): title, artist and duration.
 *
 * The old path played the first YouTube result for "Artist - Title audio",
 * which is often the music video (intro, skits, different length) or a cover.
 * YouTube Music's "songs" search returns label-uploaded album audio with
 * artist, album and duration, so we can check the match: same title, same
 * artist, same length (±7 s). If YouTube Music has nothing that fits, the
 * regular YouTube search is scored the same way; if that fails too, the
 * caller keeps its "ytsearch1:" fallback (yt-dlp's first result).
 *
 * youtubei.js's YouTube Music search answers in ~0.5 s from box83 (measured
 * 2026-11-30); results are cached so a replayed or prefetched song costs
 * nothing.
 */
import { youtubeClient, searchYouTubeWithin, withTimeout } from "./youtubeSearch";

export interface SongQuery {
  title: string;
  artist: string;
  durationSec: number | null;
}

export interface Candidate {
  id: string;
  title: string;
  artists: string[];
  durationSec: number | null;
  thumbnail: string | null;
}

export interface SongMatch extends Candidate {
  url: string;
  via: "ytmusic" | "youtube";
  score: number;
}

/** Words that mark a different recording when the song's own title doesn't have them. */
const VARIANT_WORDS = ["live", "remix", "cover", "karaoke", "instrumental", "acoustic", "sped", "slowed", "reverb", "8d", "nightcore", "edit", "version", "mix", "demo", "en directo", "en vivo"];

export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The title without "(feat. X)", "[Official Video]", " - Remastered 2011" and the like. */
export function coreTitle(title: string): string {
  return normalize(
    title
      .replace(/\s*[([][^)\]]*[)\]]/g, " ")
      .replace(/\s+(feat|ft|featuring)\.?\s.*$/i, " ")
      .replace(/\s+-\s+.*$/, " ")
  );
}

function tokens(text: string): string[] {
  return text.split(" ").filter(Boolean);
}

/** Share of the song's title words found in the candidate's title (and vice versa), 0..1. */
export function titleSimilarity(a: string, b: string): number {
  const ta = tokens(coreTitle(a));
  const tb = tokens(coreTitle(b));
  if (ta.length === 0 || tb.length === 0) return 0;
  const sb = new Set(tb);
  const sa = new Set(ta);
  const inB = ta.filter((t) => sb.has(t)).length / ta.length;
  const inA = tb.filter((t) => sa.has(t)).length / tb.length;
  return Math.min(inB, inA * 0.5 + 0.5);
}

/** Each artist of a credit like "Rihanna, JAY-Z" or "Queen & David Bowie", normalized. */
function artistNames(credit: string): string[] {
  return credit
    .split(/,|&| x | and |\bfeat\.?\b|\bft\.?\b/i)
    .map(normalize)
    .filter(Boolean);
}

/** "TLC - No Scrubs (Official Video)" without its artist: how most YouTube uploads are named. Any other title stays as it is. */
function titleAfterArtist(artist: string, title: string): string {
  const [, head, tail] = title.match(/^(.+?)\s+[-‒–—―]\s+(.+)$/) ?? [];
  if (!head) return title;
  const named = artistNames(head);
  return artistNames(artist).some((name) => named.includes(name)) ? tail : title;
}

/** 1 when one of the song's artists appears among the candidate's artists (or its title). */
export function artistSimilarity(artist: string, candidate: Candidate): number {
  const wanted = artistNames(artist);
  if (wanted.length === 0) return 0.5;
  const haystack = normalize([...candidate.artists, candidate.title].join(" "));
  return wanted.some((a) => haystack.includes(a)) ? 1 : 0;
}

/** 1 for the same length, falling off to 0 at 15 s apart; null when either is unknown. */
export function durationSimilarity(a: number | null, b: number | null): number | null {
  if (!a || !b) return null;
  const diff = Math.abs(a - b);
  if (diff <= 3) return 1;
  if (diff <= 7) return 0.8;
  if (diff <= 15) return 0.3;
  return 0;
}

/**
 * Words of a recording by somebody else, or without the singer. Catalogues
 * are full of them, often with the real artist in the title ("Hotline Bling
 * (Originally Performed by Drake)") and the song's exact length.
 */
const COVER_WORDS =
  /カラオケ|(?<= |^)(?:karaoke|караоке|instrumentals?|tribute(?! concert)|tributo a|backing track|(?:originally|as) (?:perf\p{L}*|recorded) by|in the style of|al estilo de|made (?:famous|popular) by)(?= |$)/u;

/** A karaoke, instrumental or tribute recording of a song that is none of those. */
export function isCoverOf(song: SongQuery, candidate: Candidate): boolean {
  return COVER_WORDS.test(normalize([candidate.title, ...candidate.artists].join(" "))) && !COVER_WORDS.test(normalize(`${song.title} ${song.artist}`));
}

/** What a title may say without naming another recording. */
const NEUTRAL_WORDS =
  /(?<= |^)(?:album version|(?:\d{4} )?remaster(?:ed)?(?: \d{4})?|(?:official|oficial|officiel|music|lyrics?|hd|hq|4k|explicit|video|videoclip|audio|visuali[sz]er|mv|clip))(?= |$)/gu;

/** "feat. X", up to the end of its brackets, the next ones or a " - ". */
const GUESTS = /(?<=[\s([])(?:feat|ft|featuring)\b\.?((?:(?! - )[^()[\]])*)/i;

/** The words of a title, NEUTRAL_WORDS aside, in an order of their own. */
function namingWords(text: string): string {
  return [...new Set(tokens(normalize(text).replace(NEUTRAL_WORDS, " ")))].sort().join(" ");
}

/**
 * Whether two titles name one recording. Guests may be left out of one of
 * them; any other word only one has ("English", "Ver.", a remixer, a city)
 * makes it another recording: that costs a wait, never the wrong song.
 */
function nameOneRecording(a: string, b: string): boolean {
  const [one, other] = [a, b].map((title) => {
    const guests = title.match(GUESTS)?.[1] ?? "";
    const text = normalize(guests);
    // "ft. Zed Remix": the version is in there too, so nothing is set aside.
    const version = COVER_WORDS.test(text) || tokens(text).some((word) => word === "ver" || VARIANT_WORDS.includes(word));
    return version ? { words: namingWords(title), guests: "" } : { words: namingWords(title.replace(GUESTS, " ")), guests: namingWords(guests) };
  });
  return one.words === other.words && (!one.guests || !other.guests || one.guests === other.guests);
}

function variantPenalty(song: SongQuery, candidate: Candidate): number {
  const own = ` ${normalize(song.title)} `;
  const theirs = ` ${normalize(candidate.title)} `;
  return VARIANT_WORDS.some((w) => theirs.includes(` ${w} `) && !own.includes(` ${w} `)) ? 0.5 : 0;
}

/**
 * How well a candidate fits, or null when it is not the same song: the title
 * must match, a known duration must be within 15 s, and a cover never counts.
 */
export function scoreCandidate(song: SongQuery, candidate: Candidate): number | null {
  if (isCoverOf(song, candidate)) return null;
  const title = Math.max(...[candidate.title, titleAfterArtist(song.artist, candidate.title)].map((name) => titleSimilarity(song.title, name)));
  if (title < 0.6) return null;
  const duration = durationSimilarity(song.durationSec, candidate.durationSec);
  if (duration === 0) return null;
  const artist = artistSimilarity(song.artist, candidate);
  // Without the artist, only a near-exact length can vouch for it.
  if (artist === 0 && (duration ?? 0) < 0.8) return null;
  return 3 * title + 2 * artist + 2 * (duration ?? 0.4) - variantPenalty(song, candidate);
}

export function pickBest(song: SongQuery, candidates: Candidate[]): (Candidate & { score: number }) | null {
  let best: (Candidate & { score: number }) | null = null;
  for (const c of candidates) {
    const score = scoreCandidate(song, c);
    if (score !== null && (!best || score > best.score)) best = { ...c, score };
  }
  return best;
}

export function searchTextFor(song: SongQuery): string {
  return [song.artist, coreTitle(song.title) || song.title].filter(Boolean).join(" ").trim();
}

function largest(thumbnails: Array<{ url?: string; width?: number }> | undefined): string | null {
  if (!thumbnails?.length) return null;
  const best = [...thumbnails].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
  // YouTube Music art URLs carry their size (=w120-h120-...); ask for 544 px.
  return best.url ? best.url.replace(/=w\d+-h\d+/, "=w544-h544") : null;
}

const SEARCH_TIMEOUT_MS = 4000;

async function searchYouTubeMusic(query: string, type: "song" | "video" = "song"): Promise<Candidate[]> {
  const yt = await youtubeClient();
  const result: any = await yt.music.search(query, { type });
  const items: any[] = (type === "song" ? result?.songs : result?.videos)?.contents ?? result?.contents?.flatMap((s: any) => s?.contents ?? []) ?? [];
  return items
    .filter((s) => s?.id && s?.title)
    .slice(0, 10)
    .map((s) => ({
      id: String(s.id),
      title: String(s.title),
      artists: (s.artists ?? []).map((a: any) => String(a?.name ?? "")).filter(Boolean),
      durationSec: typeof s.duration?.seconds === "number" ? s.duration.seconds : null,
      thumbnail: largest(s.thumbnail?.contents ?? s.thumbnails),
    }));
}

async function searchYouTubeVideos(query: string): Promise<Candidate[]> {
  const results = await searchYouTubeWithin(query, SEARCH_TIMEOUT_MS, 8);
  return results
    .filter((r) => !r.isLive)
    .map((r) => ({ id: r.id, title: r.title, artists: [r.author], durationSec: r.durationSec, thumbnail: null }));
}

const CACHE_MS = 12 * 60 * 60 * 1000;
const CACHE_MAX = 2000;
const cache = new Map<string, { at: number; match: SongMatch | null }>();
const inflight = new Map<string, Promise<SongMatch | null>>();

function cacheKey(song: SongQuery): string {
  // The whole title: "Song" and "Song (Instrumental)" are often of one length.
  return `${normalize(song.artist)}|${normalize(song.title)}|${song.durationSec ?? ""}`;
}

/**
 * The best YouTube video for a song, or null when nothing fits (the caller
 * then falls back to yt-dlp's first search result). Never throws.
 */
export async function resolveSong(song: SongQuery): Promise<SongMatch | null> {
  if (!song.title.trim()) return null;
  const key = cacheKey(song);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.match;
  const running = inflight.get(key);
  if (running) return running;

  const task = (async (): Promise<SongMatch | null> => {
    const query = searchTextFor(song);
    try {
      const music = (await withTimeout(searchYouTubeMusic(query), SEARCH_TIMEOUT_MS)) ?? [];
      const best = pickBest(song, music);
      if (best) return { ...best, url: `https://www.youtube.com/watch?v=${best.id}`, via: "ytmusic" };
    } catch (error) {
      console.warn(`[SongMatch] YouTube Music search failed for "${query}":`, (error as Error)?.message ?? error);
    }
    try {
      const videos = await searchYouTubeVideos(query);
      const best = pickBest(song, videos);
      if (best) return { ...best, url: `https://www.youtube.com/watch?v=${best.id}`, via: "youtube" };
    } catch (error) {
      console.warn(`[SongMatch] YouTube search failed for "${query}":`, (error as Error)?.message ?? error);
    }
    return null;
  })();

  inflight.set(key, task);
  try {
    const match = await task;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: Date.now(), match });
    return match;
  } finally {
    inflight.delete(key);
  }
}

/** Share of the words typed that a candidate's title and artists carry. */
export function wordsFound(query: string, candidate: Candidate): number {
  const typed = tokens(normalize(query));
  if (typed.length === 0) return 0;
  const theirs = new Set(tokens(normalize([candidate.title, ...candidate.artists].join(" "))));
  return typed.filter((word) => theirs.has(word)).length / typed.length;
}

/**
 * A song for the words somebody typed when YouTube's own search has nothing:
 * it answers some titles with an empty page ("S.E.X. Narcissist", names with
 * a "|") that YouTube Music finds at once, typos included. The first hit that
 * carries at least half of the words, songs before videos; null when none
 * does. Never throws.
 */
export async function songForWords(query: string): Promise<Candidate | null> {
  for (const type of ["song", "video"] as const) {
    try {
      const found = (await withTimeout(searchYouTubeMusic(query, type), SEARCH_TIMEOUT_MS)) ?? [];
      const hit = found.find((candidate) => wordsFound(query, candidate) >= 0.5);
      if (hit) return hit;
    } catch (error) {
      console.warn(`[SongMatch] YouTube Music ${type} search failed for "${query}":`, (error as Error)?.message ?? error);
    }
  }
  return null;
}

/** An artist's best-known songs on YouTube Music (at most ten); empty when it has none under that name. Never throws. */
export async function songsByArtist(artist: string): Promise<Candidate[]> {
  try {
    const found = (await withTimeout(searchYouTubeMusic(artist), SEARCH_TIMEOUT_MS)) ?? [];
    return found.filter((song) => song.artists.some((name) => normalize(name) === normalize(artist)));
  } catch (error) {
    console.warn(`[SongMatch] YouTube Music has no songs by "${artist}":`, (error as Error)?.message ?? error);
    return [];
  }
}

/**
 * The song a YouTube video carries, read from its title and channel: "Artist
 * - Title" uploads split on the dash, others take the channel's name without
 * "VEVO", " - Topic" and "Official".
 */
export function songFromVideoTitle(title: string, channel: string, durationSec: number | null): SongQuery {
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) return { artist: dash[1].trim(), title: dash[2].trim(), durationSec };
  const artist = channel
    .replace(/\s*-\s*topic$/i, "")
    .replace(/vevo$/i, "")
    .replace(/\bofficial\b/gi, "")
    .trim();
  return { artist, title: title.trim(), durationSec };
}

/** The YouTube video id in a watch/short/youtu.be link, or null. */
export function videoIdOf(url: string): string | null {
  return url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})/)?.[1] ?? null;
}

/**
 * Like pickBest, among candidates other than `excludeIds`. A music video runs
 * longer than the album audio (intro, outro, skits), so with the artist
 * confirmed a length up to 90 s apart still counts.
 */
export function pickAlternative(song: SongQuery, candidates: Candidate[], excludeIds: ReadonlySet<string>): (Candidate & { score: number }) | null {
  const fresh = candidates.filter((c) => !excludeIds.has(c.id));
  const strict = pickBest(song, fresh);
  if (strict) return strict;
  const sameArtist = fresh.filter(
    (c) => artistSimilarity(song.artist, c) === 1 && (!song.durationSec || !c.durationSec || Math.abs(song.durationSec - c.durationSec) <= 90)
  );
  return pickBest({ ...song, durationSec: null }, sameArtist);
}

/** The same recording in another upload: same title, artist and length, and both the plain song or the same version of it. */
export function isSameRecording(song: SongQuery, candidate: Candidate): boolean {
  return (
    scoreCandidate(song, candidate) !== null &&
    (durationSimilarity(song.durationSec, candidate.durationSec) ?? 0) >= 0.8 &&
    // The artist's own upload: in the title alone, the name may be there because somebody else sings it.
    artistSimilarity(song.artist, { ...candidate, title: "" }) === 1 &&
    nameOneRecording(song.title, titleAfterArtist(song.artist, candidate.title))
  );
}

/**
 * Another upload of the same song, for when the one we have cannot be played
 * (age-restricted, removed, private, or no way to fetch it worked). Searches
 * YouTube Music first (album audio is rarely age-gated), then YouTube. Never
 * throws; not cached, since the failure that brings us here is rare.
 */
export async function resolveAlternative(song: SongQuery, excludeIds: ReadonlySet<string>): Promise<SongMatch | null> {
  if (!song.title.trim()) return null;
  const query = searchTextFor(song);
  try {
    const music = (await withTimeout(searchYouTubeMusic(query), SEARCH_TIMEOUT_MS)) ?? [];
    const best = pickAlternative(song, music, excludeIds);
    if (best) return { ...best, url: `https://www.youtube.com/watch?v=${best.id}`, via: "ytmusic" };
  } catch (error) {
    console.warn(`[SongMatch] YouTube Music search failed for "${query}":`, (error as Error)?.message ?? error);
  }
  try {
    const best = pickAlternative(song, await searchYouTubeVideos(query), excludeIds);
    if (best) return { ...best, url: `https://www.youtube.com/watch?v=${best.id}`, via: "youtube" };
  } catch (error) {
    console.warn(`[SongMatch] YouTube search failed for "${query}":`, (error as Error)?.message ?? error);
  }
  return null;
}
