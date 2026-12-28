/**
 * Listener levels: the pure rules (no Discord, no database). The tracker
 * (services/levels/tracker.ts) feeds it listening minutes and song requests;
 * the card and the commands read levels, tiers and taste from it.
 *
 * Design: docs/superpowers/specs/2026-12-16-listener-levels-design.md
 */

/** XP for one minute listened. */
export const XP_PER_MINUTE = 1;
/** Listening XP a person can earn per UTC day (4 hours): stops 24/7 AFK farming. */
export const LISTEN_XP_DAILY_CAP = 240;
/** Crew (members of the official server) earn one extra XP every this many minutes: +20%. */
export const CREW_BONUS_EVERY = 5;
/** Their daily listening cap grows by the same share. */
export const CREW_LISTEN_XP_DAILY_CAP = LISTEN_XP_DAILY_CAP + LISTEN_XP_DAILY_CAP / CREW_BONUS_EVERY;
/** XP when the person hears a song they asked for (once per song and day). */
export const XP_PER_REQUEST = 3;
export const REQUEST_XP_DAILY_CAP = 60;
/** Streak bonus = this x the streak length, up to STREAK_BONUS_MAX_DAYS. */
export const STREAK_BONUS_PER_DAY = 10;
export const STREAK_BONUS_MAX_DAYS = 7;
export const MAX_LEVEL = 99;
/** Artists kept per person (by minutes); the long tail is dropped. */
export const MAX_ARTISTS = 200;

/** XP needed to go from `level` to `level + 1`. */
export function xpToNext(level: number): number {
  return 60 + 20 * (Math.max(1, level) - 1);
}

/** Total XP needed to reach `level` from zero. */
export function totalXpForLevel(level: number): number {
  const n = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level))) - 1;
  return 60 * n + 10 * n * (n - 1);
}

export function levelForXp(xp: number): number {
  let level = 1;
  while (level < MAX_LEVEL && totalXpForLevel(level + 1) <= xp) level++;
  return level;
}

export interface LevelProgress {
  level: number;
  /** XP earned inside the current level. */
  into: number;
  /** XP the current level takes in total (0 at the max level). */
  needed: number;
  /** 0..1 */
  ratio: number;
}

export function levelProgress(xp: number): LevelProgress {
  const level = levelForXp(Math.max(0, xp));
  if (level >= MAX_LEVEL) return { level, into: 0, needed: 0, ratio: 1 };
  const into = Math.max(0, xp) - totalXpForLevel(level);
  const needed = xpToNext(level);
  return { level, into, needed, ratio: Math.min(1, into / needed) };
}

export type TierId = "ticket" | "frontrow" | "backstage" | "sidestage" | "mainstage" | "headliner";

export interface Tier {
  id: TierId;
  /** First level of the tier. */
  from: number;
  /** Stamp file in assets/profile/tiers. */
  stamp: number;
  /** Stage colour (DESIGN.md) the card uses for the tier. */
  color: string;
}

export const TIERS: readonly Tier[] = [
  { id: "ticket", from: 1, stamp: 1, color: "#151515" },
  { id: "frontrow", from: 5, stamp: 2, color: "#e8402a" },
  { id: "backstage", from: 10, stamp: 3, color: "#2a5bd7" },
  { id: "sidestage", from: 20, stamp: 4, color: "#1f9d55" },
  { id: "mainstage", from: 35, stamp: 5, color: "#7c4ddb" },
  { id: "headliner", from: 50, stamp: 6, color: "#c2187a" }
];

/** The level the personal poster unlocks at (the Backstage tier). */
export const POSTER_LEVEL = 10;

export function tierForLevel(level: number): Tier {
  let tier = TIERS[0];
  for (const t of TIERS) if (level >= t.from) tier = t;
  return tier;
}

export function nextTier(level: number): Tier | null {
  return TIERS.find((t) => t.from > level) ?? null;
}

/** The part of a profile the XP rules read and write. */
export interface XpState {
  xp: number;
  /** UTC day (YYYY-MM-DD) the daily counters belong to. */
  day: string;
  listenXpToday: number;
  requestXpToday: number;
  streak: number;
  bestStreak: number;
  /** Last UTC day with at least one listening minute. */
  lastListenDay: string | null;
}

export function emptyXpState(day: string): XpState {
  return { xp: 0, day, listenXpToday: 0, requestXpToday: 0, streak: 0, bestStreak: 0, lastListenDay: null };
}

export function previousDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

function rollDay(state: XpState, day: string): XpState {
  return state.day === day ? { ...state } : { ...state, day, listenXpToday: 0, requestXpToday: 0 };
}

export interface Award {
  state: XpState;
  /** XP added in total (minutes + streak bonus or request). */
  gained: number;
  /** Streak bonus inside `gained` (first listen of a day only). */
  streakBonus: number;
  levelBefore: number;
  levelAfter: number;
}

function award(before: XpState, after: XpState, streakBonus: number): Award {
  return {
    state: after,
    gained: after.xp - before.xp,
    streakBonus,
    levelBefore: levelForXp(before.xp),
    levelAfter: levelForXp(after.xp)
  };
}

/** One or more minutes listened on `day`. `crewBonus`: the extra XP crew get for them (null = not crew). */
export function awardListening(before: XpState, minutes: number, day: string, crewBonus: number | null = null): Award {
  const state = rollDay(before, day);
  let streakBonus = 0;
  if (minutes > 0 && state.lastListenDay !== day) {
    state.streak = state.lastListenDay === previousDay(day) ? state.streak + 1 : 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    state.lastListenDay = day;
    streakBonus = STREAK_BONUS_PER_DAY * Math.min(state.streak, STREAK_BONUS_MAX_DAYS);
  }
  const cap = crewBonus === null ? LISTEN_XP_DAILY_CAP : CREW_LISTEN_XP_DAILY_CAP;
  const listenXp = Math.max(0, Math.min(minutes * XP_PER_MINUTE + (crewBonus ?? 0), cap - state.listenXpToday));
  state.listenXpToday += listenXp;
  state.xp += listenXp + streakBonus;
  return award(before, state, streakBonus);
}

/** A song the person asked for started. */
export function awardRequest(before: XpState, day: string): Award {
  const state = rollDay(before, day);
  const xp = Math.max(0, Math.min(XP_PER_REQUEST, REQUEST_XP_DAILY_CAP - state.requestXpToday));
  state.requestXpToday += xp;
  state.xp += xp;
  return award(before, state, 0);
}

/** The streak as it stands today: a streak whose last day is older than yesterday is over. */
export function liveStreak(state: Pick<XpState, "streak" | "lastListenDay">, today: string): number {
  if (!state.lastListenDay) return 0;
  return state.lastListenDay === today || state.lastListenDay === previousDay(today) ? state.streak : 0;
}

// ── Taste ─────────────────────────────────────────────────────────────────────

const AUTHOR_NOISE = [
  /\s*-\s*topic$/i,
  /vevo$/i,
  /\s*\((official|oficial)[^)]*\)$/i,
  /\s+(official|oficial)(\s+(channel|music|artist))?$/i,
  /\s*\b(music|tv)$/i
];
/**
 * Only explicit featuring markers and list separators split an author: "&",
 * "+" and "y" are part of too many band names ("Simon & Garfunkel"). A comma
 * before "The" is a name too ("Tyler, The Creator").
 */
const FEATURING = /\s+(?:feat\.?|ft\.?|featuring)\s+|\s+x\s+|\s*;\s*|\s*,(?!\s*the\b)\s*/i;
const UNKNOWN_AUTHORS = new Set(["", "unknown", "unknown artist", "various artists", "varios artistas", "n/a", "null", "undefined"]);

/**
 * The lead artist of a track author, cleaned of YouTube channel noise
 * ("Daft Punk - Topic", "DuaLipaVEVO", "Bad Bunny feat. Drake"). null when
 * nothing usable is left.
 */
export function leadArtist(author: string | null | undefined): string | null {
  let name = (author ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
  for (const noise of AUTHOR_NOISE) name = name.replace(noise, "").trim();
  name = name.split(FEATURING)[0]?.trim() ?? "";
  if (name.length > 60) name = name.slice(0, 60).trim();
  return UNKNOWN_AUTHORS.has(name.toLowerCase()) ? null : name;
}

/** Map/lookup key for an artist name. */
export function artistKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export interface ArtistMinutes {
  key: string;
  name: string;
  minutes: number;
}

/** Adds minutes to an artist, keeping the list sorted and at most MAX_ARTISTS long. */
export function addArtistMinutes(list: readonly ArtistMinutes[], name: string, minutes: number): ArtistMinutes[] {
  const key = artistKey(name);
  if (!key || minutes <= 0) return [...list];
  const out = list.map((a) => ({ ...a }));
  const found = out.find((a) => a.key === key);
  if (found) found.minutes += minutes;
  else out.push({ key, name, minutes });
  out.sort((a, b) => b.minutes - a.minutes);
  return out.slice(0, MAX_ARTISTS);
}

export const GENRES = [
  "pop",
  "hiphop",
  "rock",
  "electronic",
  "latin",
  "rnb",
  "metal",
  "indie",
  "jazz",
  "classical",
  "asiapop",
  "country"
] as const;
export type Genre = (typeof GENRES)[number];
/** The panel used when no genre is known yet. */
export type GenrePanel = Genre | "mixed";

export function isGenre(value: unknown): value is Genre {
  return typeof value === "string" && (GENRES as readonly string[]).includes(value);
}

/** Minutes per genre, biggest first; artists with no known genre are left out. */
export function genreMinutes(
  artists: readonly ArtistMinutes[],
  genreOf: (key: string) => Genre | null | undefined
): Array<{ genre: Genre; minutes: number }> {
  const totals = new Map<Genre, number>();
  for (const a of artists) {
    const g = genreOf(a.key);
    if (g) totals.set(g, (totals.get(g) ?? 0) + a.minutes);
  }
  return [...totals].map(([genre, minutes]) => ({ genre, minutes })).sort((a, b) => b.minutes - a.minutes);
}

/** The genre panel for a card: the top genre once it holds a fair share, else "mixed". */
export function panelGenre(byGenre: ReadonlyArray<{ genre: Genre; minutes: number }>): GenrePanel {
  const total = byGenre.reduce((s, g) => s + g.minutes, 0);
  const top = byGenre[0];
  return top && top.minutes >= total * 0.3 ? top.genre : "mixed";
}

// ── Profile updates ───────────────────────────────────────────────────────────

/** Everything the tracker changes on a profile. */
export interface ProfileStats extends XpState {
  minutes: number;
  songs: number;
  requests: number;
  artists: ArtistMinutes[];
}

export interface MinuteHeard {
  /** Lead artist of what played, null for guess-game previews and unknown authors. */
  artist: string | null;
  /** A different song from the one this person heard the minute before. */
  newSong: boolean;
}

/** One listening minute. Crew get an extra XP on every CREW_BONUS_EVERY-th minute. */
export function applyListenMinute(before: ProfileStats, heard: MinuteHeard, day: string, crew = false): { stats: ProfileStats; award: Award } {
  const bonus = (before.minutes + 1) % CREW_BONUS_EVERY === 0 ? 1 : 0;
  const result = awardListening(before, 1, day, crew ? bonus : null);
  const stats: ProfileStats = {
    ...before,
    ...result.state,
    minutes: before.minutes + 1,
    songs: before.songs + (heard.newSong ? 1 : 0),
    artists: heard.artist ? addArtistMinutes(before.artists, heard.artist, 1) : before.artists
  };
  return { stats, award: result };
}

/** A song this person requested started playing. */
export function applyRequest(before: ProfileStats, day: string): { stats: ProfileStats; award: Award } {
  const result = awardRequest(before, day);
  return { stats: { ...before, ...result.state, requests: before.requests + 1 }, award: result };
}

/** XP given at once, outside the daily limits (joining the official server). */
export function awardBonus(before: ProfileStats, xp: number): { stats: ProfileStats; award: Award } {
  const stats: ProfileStats = { ...before, xp: before.xp + Math.max(0, xp) };
  return { stats, award: award(before, stats, 0) };
}
