/**
 * Usage measurement shared by the bot and the dashboard: how many servers and
 * people actually use Bypass, and how many voice channels it plays in.
 *
 * Who counts:
 *   - An active server played music or ran a command that UTC day.
 *   - An active user ran a command, requested a song, or sat in a voice
 *     channel while Bypass was playing there (a listener). Listeners are why
 *     this exists: most people in a music session never type a command.
 *
 * Where it lives:
 *   - Live (Redis, written by every Bypass instance): per-day sets of server
 *     ids and hashed user ids, a per-day hash of counters and peaks, an
 *     all-time peak hash and lifetime totals. Day keys expire after
 *     USAGE_DAY_TTL_S, enough to union the last 30 days for monthly actives.
 *   - History (Mongo `metricssnapshots`, written by the primary): one row per
 *     day with the counts below, so the numbers survive the Redis expiry and
 *     the 90-day `botevents` TTL.
 *
 * Pure module: no I/O and no Node imports, safe for client components.
 */

/** Day keys live this long: 30 days of monthly-active unions plus slack. */
export const USAGE_DAY_TTL_S = 40 * 86400;
/** Per-minute fleet buckets only feed the peak; a few minutes is plenty. */
export const USAGE_MINUTE_TTL_S = 600;
/** How often each instance samples its voice channels. */
export const USAGE_SAMPLE_MS = 60_000;
/** Seconds past the minute every instance samples at, so all instances land in the same bucket. */
export const USAGE_SAMPLE_OFFSET_MS = 5_000;

export type UsageSetKind = "guilds" | "users" | "listeners" | "commandUsers";

export const usageKeys = {
  /** Hash of counters and peaks for one UTC day (fields: UsageDayField). */
  day: (date: string) => `usage:day:${date}`,
  /** Set of server ids or hashed user ids active on one UTC day. */
  set: (date: string, kind: UsageSetKind) => `usage:${kind}:${date}`,
  /** Hash `vc:<instance>` / `l:<instance>` for one minute, summed across the fleet for the peak. */
  minute: (minute: number) => `usage:minute:${minute}`,
  /** All-time peaks with the ISO time each was reached. */
  peak: "usage:peak",
  /** Lifetime counters (listening minutes, voice minutes, sessions, plays). */
  totals: "usage:totals",
  /** Marker: the one-time backfill from `botevents` has run. */
  backfilled: "usage:backfilled:v1"
} as const;

/** Counter and peak fields of the day hash and the totals hash. */
export const USAGE_FIELDS = {
  plays: "plays",
  listeningMinutes: "listeningMinutes",
  voiceMinutes: "voiceMinutes",
  voiceSessions: "voiceSessions",
  peakVoiceChannels: "peakVoiceChannels",
  peakListeners: "peakListeners"
} as const;

/** One day of usage, as stored in `metricssnapshots` and shown in /admin. */
export interface UsageDay {
  date: string;
  /** Servers that played music or ran a command. */
  activeGuilds: number;
  /** Command users, song requesters and listeners, each person once. */
  activeUsers: number;
  /** People in a voice channel while Bypass played there. */
  listeners: number;
  /** People who ran a command. */
  commandUsers: number;
  /** Songs started. */
  plays: number;
  /** Most voice channels playing at the same minute, across the fleet. */
  peakVoiceChannels: number;
  /** Most listeners at the same minute, across the fleet. */
  peakListeners: number;
  /** Sum over sampled minutes of the listeners in playing channels. */
  listeningMinutes: number;
  /** Sum over sampled minutes of the channels playing. */
  voiceMinutes: number;
  /** Times Bypass started playing in a channel it wasn't playing in a minute earlier. */
  voiceSessions: number;
}

/** Rolling actives ending on a day (that day plus the previous 6 or 29). */
export interface UsageRolling {
  wauGuilds: number;
  wauUsers: number;
  mauGuilds: number;
  mauUsers: number;
}

/**
 * Where a day's numbers came from: "live" = the Redis tracker (listeners
 * included), "events" = rebuilt from `botevents` (commands and song
 * requests only, no listeners).
 */
export type UsageSource = "live" | "events";

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The `n` UTC days ending today, oldest first. */
export function lastUtcDays(n: number, nowMs: number): string[] {
  const out: string[] = [];
  const today = Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), new Date(nowMs).getUTCDate());
  for (let i = n - 1; i >= 0; i--) out.push(utcDay(today - i * 86_400_000));
  return out;
}

/** The `n` UTC days ending on `date` (inclusive), oldest first. */
export function daysEndingOn(date: string, n: number): string[] {
  const end = Date.parse(`${date}T00:00:00.000Z`);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(utcDay(end - i * 86_400_000));
  return out;
}

export function minuteBucket(ms: number): number {
  return Math.floor(ms / 60_000);
}

/** Delay until the next sample slot (USAGE_SAMPLE_OFFSET_MS past a minute). */
export function msUntilNextSample(nowMs: number): number {
  const into = (nowMs - USAGE_SAMPLE_OFFSET_MS) % 60_000;
  const wait = 60_000 - (into < 0 ? into + 60_000 : into);
  return wait === 60_000 ? 0 : wait;
}

/** One voice connection as the sampler sees it. */
export interface VoiceSampleInput {
  guildId: string;
  channelId: string | null;
  playing: boolean;
  /** Ids of the people (not bots) in the channel. */
  listenerIds: string[];
}

export interface VoiceSample {
  /** Channels where Bypass is playing right now. */
  voiceChannels: number;
  /** People in those channels (a person in two servers' channels counts twice, like Discord shows it). */
  listeners: number;
  /** Servers with a channel playing. */
  guildIds: string[];
  /** Everyone in a playing channel, deduplicated. */
  listenerIds: string[];
  /** `guildId:channelId` of each playing channel, to spot new sessions between samples. */
  channelKeys: string[];
}

/** Pure: reduce this instance's connections to what the tracker records. Paused or idle channels don't count. */
export function summarizeVoice(connections: VoiceSampleInput[]): VoiceSample {
  const playing = connections.filter((c) => c.playing && c.channelId);
  const listenerIds = new Set<string>();
  let listeners = 0;
  for (const c of playing) {
    listeners += c.listenerIds.length;
    for (const id of c.listenerIds) listenerIds.add(id);
  }
  return {
    voiceChannels: playing.length,
    listeners,
    guildIds: [...new Set(playing.map((c) => c.guildId))],
    listenerIds: [...listenerIds],
    channelKeys: playing.map((c) => `${c.guildId}:${c.channelId}`)
  };
}

/** Channels playing now that weren't in the previous sample. */
export function newSessions(previous: ReadonlySet<string>, current: string[]): number {
  return current.filter((key) => !previous.has(key)).length;
}

/**
 * Lua: record this instance's minute counts, sum the fleet's for that minute,
 * and raise the day's and the all-time peaks. Atomic, so concurrent
 * instances never lose a peak.
 *   KEYS: minute bucket, day hash, peak hash
 *   ARGV: instance, voiceChannels, listeners, minute TTL, day TTL, ISO now
 * Returns { fleetVoiceChannels, fleetListeners }.
 */
export const PEAK_SCRIPT = `
redis.call('HSET', KEYS[1], 'vc:' .. ARGV[1], ARGV[2], 'l:' .. ARGV[1], ARGV[3])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[4]))
local all = redis.call('HGETALL', KEYS[1])
local vc, l = 0, 0
for i = 1, #all, 2 do
  local f, v = all[i], tonumber(all[i + 1]) or 0
  if string.sub(f, 1, 3) == 'vc:' then vc = vc + v elseif string.sub(f, 1, 2) == 'l:' then l = l + v end
end
local function raise(key, field, value, stamp)
  local cur = tonumber(redis.call('HGET', key, field) or '0') or 0
  if value > cur then
    redis.call('HSET', key, field, value)
    if stamp then redis.call('HSET', key, field .. 'At', stamp) end
  end
end
raise(KEYS[2], 'peakVoiceChannels', vc, nil)
raise(KEYS[2], 'peakListeners', l, nil)
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[5]))
raise(KEYS[3], 'peakVoiceChannels', vc, ARGV[6])
raise(KEYS[3], 'peakListeners', l, ARGV[6])
return { vc, l }
`;

const toNum = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Parse a day hash (strings from Redis) plus set sizes into a UsageDay. */
export function usageDayFrom(
  date: string,
  hash: Record<string, string> | null | undefined,
  sizes: { guilds: number; users: number; listeners: number; commandUsers: number }
): UsageDay {
  const h = hash ?? {};
  return {
    date,
    activeGuilds: sizes.guilds,
    activeUsers: sizes.users,
    listeners: sizes.listeners,
    commandUsers: sizes.commandUsers,
    plays: toNum(h.plays),
    peakVoiceChannels: toNum(h.peakVoiceChannels),
    peakListeners: toNum(h.peakListeners),
    listeningMinutes: toNum(h.listeningMinutes),
    voiceMinutes: toNum(h.voiceMinutes),
    voiceSessions: toNum(h.voiceSessions)
  };
}

export interface UsagePeak {
  voiceChannels: number;
  voiceChannelsAt: string | null;
  listeners: number;
  listenersAt: string | null;
}

export function usagePeakFrom(hash: Record<string, string> | null | undefined): UsagePeak {
  const h = hash ?? {};
  return {
    voiceChannels: toNum(h.peakVoiceChannels),
    voiceChannelsAt: h.peakVoiceChannelsAt || null,
    listeners: toNum(h.peakListeners),
    listenersAt: h.peakListenersAt || null
  };
}

export interface UsageTotals {
  listeningMinutes: number;
  voiceMinutes: number;
  voiceSessions: number;
  plays: number;
}

export function usageTotalsFrom(hash: Record<string, string> | null | undefined): UsageTotals {
  const h = hash ?? {};
  return {
    listeningMinutes: toNum(h.listeningMinutes),
    voiceMinutes: toNum(h.voiceMinutes),
    voiceSessions: toNum(h.voiceSessions),
    plays: toNum(h.plays)
  };
}

/** Listening hours, rounded down: "hours of music people listened to". */
export function listeningHours(minutes: number): number {
  return Math.floor(Math.max(0, minutes) / 60);
}
