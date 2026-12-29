import { leadArtist, type TierId } from "../levels/logic";

/**
 * The official server's automatic life: pure rules (no Discord, no database).
 * Design: docs/superpowers/specs/2026-12-27-living-support-server-design.md
 */

// ── Crew ──────────────────────────────────────────────────────────────────────

/** The role everyone who joins gets. */
export const CREW_ROLE = "Crew";
/** Role per listener tier; the first tier is where everyone starts, so it has none. */
export const TIER_ROLES: Record<Exclude<TierId, "ticket">, { emoji: string; name: string; color: number }> = {
  frontrow: { emoji: "🎫", name: "Front Row", color: 0xe8402a },
  backstage: { emoji: "🎤", name: "Backstage", color: 0x2a5bd7 },
  sidestage: { emoji: "🔊", name: "Side Stage", color: 0x1f9d55 },
  mainstage: { emoji: "⚡", name: "Main Stage", color: 0x7c4ddb },
  headliner: { emoji: "👑", name: "Headliner", color: 0xc2187a }
};

/** Which tier role a member should gain and which to lose, by role name. */
export function tierRoleChanges(tier: TierId, held: readonly string[]): { add: string | null; remove: string[] } {
  const wanted = tier === "ticket" ? null : TIER_ROLES[tier].name;
  const names = Object.values(TIER_ROLES).map((r) => r.name);
  return {
    add: wanted && !held.includes(wanted) ? wanted : null,
    remove: held.filter((name) => names.includes(name) && name !== wanted)
  };
}

// ── Videos ────────────────────────────────────────────────────────────────────

export interface Video {
  id: string;
  title: string;
  publishedAt: number;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
    if (dec || hex) {
      const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[String(name).toLowerCase()] ?? all;
  });
}

/** The videos in a YouTube channel feed (Atom), newest first as YouTube lists them. */
export function parseFeed(xml: string): Video[] {
  const videos: Video[] = [];
  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = /<yt:videoId>([\w-]{11})<\/yt:videoId>/.exec(entry)?.[1];
    const title = /<title>([\s\S]*?)<\/title>/.exec(entry)?.[1];
    const publishedAt = Date.parse(/<published>([^<]+)<\/published>/.exec(entry)?.[1] ?? "");
    if (id && title && Number.isFinite(publishedAt)) videos.push({ id, title: decodeXml(title).trim(), publishedAt });
  }
  return videos;
}

/** Videos the channel does not show yet, oldest first, a few at a time. */
export function videosToPost(feed: readonly Video[], posted: readonly string[], max = 3): Video[] {
  return feed
    .filter((v) => !posted.some((text) => text.includes(v.id)))
    .sort((a, b) => a.publishedAt - b.publishedAt)
    .slice(0, max);
}

// ── Daily poll ────────────────────────────────────────────────────────────────

/** UTC hour from which the day's poll goes out (morning in the Americas, afternoon in Europe). */
export const DAILY_HOUR_UTC = 15;
/** The last poll must be at least this old, so a late one does not double up with the next. */
const DAILY_GAP_MS = 20 * 3_600_000;

export function dailyDue(now: Date, lastPollAt: number | null): boolean {
  return now.getUTCHours() >= DAILY_HOUR_UTC && (lastPollAt === null || now.getTime() - lastPollAt >= DAILY_GAP_MS);
}

export interface DailyPoll {
  question: string;
  answers: Array<{ text: string; emoji: string }>;
}

/** Discord's limits: 300 characters for the question, 55 for an answer. */
const QUESTION_MAX = 200;
const ANSWER_MAX = 55;
const SINGLE_EMOJI = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*|\p{Regional_Indicator}{2})$/u;

/** The model's poll made safe to post, or null when it is not a usable poll. */
export function cleanPoll(raw: unknown): DailyPoll | null {
  const poll = raw as Partial<DailyPoll> | null;
  const text = (value: unknown, max: number) => stripLinks(String(value ?? "")).replace(/\s+/g, " ").trim().slice(0, max).trim();
  const question = text(poll?.question, QUESTION_MAX);
  const seen = new Set<string>();
  const answers: DailyPoll["answers"] = [];
  for (const answer of Array.isArray(poll?.answers) ? poll!.answers : []) {
    const label = text(answer?.text, ANSWER_MAX);
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    const emoji = String(answer?.emoji ?? "").trim();
    answers.push({ text: label, emoji: SINGLE_EMOJI.test(emoji) ? emoji : "🎵" });
  }
  return question.length >= 10 && answers.length >= 2 ? { question, answers: answers.slice(0, 5) } : null;
}

const poll = (question: string, ...answers: Array<[string, string]>): DailyPoll => ({
  question,
  answers: answers.map(([emoji, text]) => ({ emoji, text }))
});

/** Used when the AI has no answer. */
export const FALLBACK_POLLS: readonly DailyPoll[] = [
  poll("What does your voice channel sound like late at night?", ["☕", "Lo-fi"], ["🎷", "Jazz"], ["🎧", "Hip-hop"], ["🔥", "Whatever the loudest person picks"]),
  poll("One decade of music for the rest of your life. Which one?", ["🕺", "70s"], ["📼", "80s"], ["💿", "90s"], ["🎧", "2000s"], ["📱", "2010s and later"]),
  poll("Best song to test new headphones with?", ["🎸", "Something with real drums"], ["⚡", "Electronic with deep bass"], ["🎻", "Orchestral"], ["🎤", "A single voice"]),
  poll("Album listener or playlist listener?", ["💿", "Albums, start to end"], ["🔀", "Playlists on shuffle"], ["📻", "Radio, surprise me"], ["🔁", "One song on loop for a week"]),
  poll("Which instrument do you wish you could play?", ["🎸", "Guitar"], ["🎹", "Piano"], ["🥁", "Drums"], ["🎻", "Violin"], ["🎷", "Saxophone"]),
  poll("When do you skip a song?", ["⏱️", "In the first 5 seconds"], ["🎤", "When the vocals start"], ["🙅", "Never, it's rude"], ["⏭️", "I skip before it starts"]),
  poll("What do you play to focus?", ["☕", "Lo-fi"], ["🎻", "Classical"], ["🔥", "Metal"], ["🤫", "Silence"])
];

export function fallbackPoll(recentQuestions: readonly string[], random: () => number = Math.random): DailyPoll {
  const fresh = FALLBACK_POLLS.filter((p) => !recentQuestions.includes(p.question));
  const pool = fresh.length ? fresh : FALLBACK_POLLS;
  return pool[Math.floor(random() * pool.length)];
}

// ── AI answers ────────────────────────────────────────────────────────────────

/** A link to our own pages and nothing else: no user name, no port, and no second link glued to its end. */
const ALLOWED_LINK = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:bypassmusicbot\.com|patreon\.com|top\.gg)(?:[/?#][\w\-./?=&%#~+]*)?$/i;
/** Anything that Discord could turn into a link, with or without a scheme, up to the next space. */
const LINK = /(?:https?:\/\/|www\.)[^\s<>]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>]*/gi;
/** What a sentence puts after a link. */
const TAIL = /[).,;:!?'"*_\]|~`]*$/;

/** Text without mentions or links to anywhere but our own pages: people can talk a model into writing either. */
export function stripLinks(text: string): string {
  // Mentions go first, until none is left: taking one out can join the halves of a link or of another mention.
  let clean = text;
  for (let before = ""; before !== clean; ) {
    before = clean;
    clean = clean.replace(/<[@#][!&]?\d*>/g, "");
  }
  return clean
    .replace(/\[([^\]]*)\]\(\s*<?([^)>\s]+)>?[^)]*\)/g, (all, label, url) => (ALLOWED_LINK.test(url) ? all : label))
    .replace(LINK, (link) => {
      const tail = TAIL.exec(link)![0];
      return ALLOWED_LINK.test(link.slice(0, link.length - tail.length)) ? link : `(link removed)${tail}`;
    })
    .replace(/@(everyone|here)/gi, "@\u200b$1")
    .trim();
}

// ── Stats ─────────────────────────────────────────────────────────────────────

/** An artist is only named in public when people of this many servers asked for them. */
export const ARTIST_MIN_SERVERS = 2;

/** Song authors with the servers they were asked for in -> the week's artists, most servers first, then most plays. */
export function topArtists(rows: ReadonlyArray<{ author: string; plays: number; guilds: readonly string[] }>, max = 6): string[] {
  const artists = new Map<string, { name: string; plays: number; guilds: Set<string> }>();
  for (const row of rows) {
    const name = leadArtist(row.author);
    if (!name) continue;
    const key = name.toLowerCase();
    const artist = artists.get(key) ?? { name, plays: 0, guilds: new Set<string>() };
    artist.plays += row.plays;
    for (const guild of row.guilds) artist.guilds.add(guild);
    artists.set(key, artist);
  }
  return [...artists.values()]
    .filter((a) => a.guilds.size >= ARTIST_MIN_SERVERS)
    .sort((a, b) => b.guilds.size - a.guilds.size || b.plays - a.plays)
    .slice(0, max)
    .map((a) => a.name);
}

// ── Live counters ─────────────────────────────────────────────────────────────

/** What the counters read from /api/public/stats. */
export interface CounterStats {
  servers?: number | null;
  members?: number | null;
  listeningHours?: number | null;
  songsPlayed?: number | null;
}

export interface Counter {
  /** The channel's name up to the colon: how the bot finds it. */
  label: string;
  key: keyof CounterStats;
  /** "104.9K" from ten thousand on, for a number whose units say nothing. */
  compact?: boolean;
}

export const COUNTERS: readonly Counter[] = [
  { label: "🌍 Servers", key: "servers" },
  { label: "👥 Members reached", key: "members", compact: true },
  { label: "🎧 Hours played", key: "listeningHours" },
  { label: "🎵 Songs played", key: "songsPlayed" }
];

/** Whether a channel name is one of the counters. */
export const isCounter = (channelName: string): boolean => COUNTERS.some((c) => channelName.startsWith(`${c.label}:`));

const EXACT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** The channel name for a counter; null when its number is missing or zero, which only happens while something is down. */
export function counterName(counter: Counter, stats: CounterStats): string | null {
  const value = stats[counter.key];
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return `${counter.label}: ${(counter.compact && value >= 10_000 ? COMPACT : EXACT).format(value)}`;
}

// ── Changelog ─────────────────────────────────────────────────────────────────

/** An entry of dashboard/src/data/updates.ts, as /api/public/updates gives it. */
export interface SiteUpdate {
  id: string;
  date: string;
  kind: string;
  text: string;
}

const DAY_MS = 86_400_000;
/** An improvement older than this is history: the first run and a lost Redis post no backlog. */
const UPDATE_FRESH_DAYS = 3;
/** Same for a release, which pings. */
const RELEASE_FRESH_DAYS = 14;
/** Lines per message: 12 of 240 characters fit in one. */
const UPDATES_PER_POST = 12;

const isFresh = (date: string, days: number, now: number) => Date.parse(`${date}T00:00:00Z`) >= now - days * DAY_MS;

/** Improvements the channel does not show yet, oldest first. `texts`: the channel's recent posts as JSON, when `posted` is lost. */
export function updatesToPost(list: readonly SiteUpdate[], posted: readonly string[], texts: readonly string[], now: number): SiteUpdate[] {
  return list
    .filter((u) => typeof u?.id === "string" && typeof u.text === "string" && isFresh(u.date, UPDATE_FRESH_DAYS, now))
    .filter((u) => !posted.includes(u.id) && !texts.some((text) => text.includes(JSON.stringify(u.text).slice(1, -1))))
    .reverse()
    .slice(0, UPDATES_PER_POST);
}

const UPDATE_KINDS: Record<string, string> = { new: "✨ **New:**", fix: "🔧 **Fixed:**", better: "⚡ **Better:**" };

export function updateLine(update: SiteUpdate): string {
  return `${UPDATE_KINDS[update.kind] ?? UPDATE_KINDS.better} ${update.text}`;
}

/** Versions whose announcement is among the channel's posts. */
export function releasesIn(releases: ReadonlyArray<{ version: string }>, texts: readonly string[]): string[] {
  return releases.map((r) => r.version).filter((version) => texts.some((text) => text.includes(`🆕 v${version} ·`)));
}

/** Releases to announce: recent and not in `posted` (versions). */
export function releasesToPost<T extends { version: string; date: string }>(releases: readonly T[], posted: readonly string[], now: number): T[] {
  return releases.filter((r) => isFresh(r.date, RELEASE_FRESH_DAYS, now) && !posted.includes(r.version));
}
