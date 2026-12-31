import type { SlowVoice } from "../voiceReady";
import type { SongFetch } from "../ytdlpStream";
import type {
  CommandBotEvent,
  ErrorBotEvent,
  ErrorScope,
  FeedbackBotEvent,
  GameBotEvent,
  GuildBotEvent,
  GuildEventType,
  PassBotEvent,
  TrackBotEvent,
  TrackEventType,
  VoiceLossCause,
  WaitReason
} from "../../shared/types";

export const MAX_STACK = 2000;
export const MAX_MESSAGE = 500;

export function truncate(s: string | undefined | null, max: number): string | undefined {
  if (!s) return undefined;
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

export function errorMessage(err: unknown): string | undefined {
  if (err === undefined || err === null) return undefined;
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/** Refusals whose event keeps `query`: what was searched for, or the extension and type of a refused upload. */
const QUERY_REFUSALS = new Set(["noResults", "invalidFile", "cantJoin"]);

export function commandEvent(p: {
  guildId: string;
  userId: string;
  command: string;
  subcommand?: string | null;
  ok: boolean;
  /** Time since the command arrived. The event's `durationMs` is this without `waitedMs`. */
  durationMs: number;
  error?: unknown;
  /** Why a command that ran fine still did nothing for the user (see noteRefusal). */
  refused?: string;
  /** How much of that time went waiting for the member (see noteWait); recorded apart. */
  waitedMs?: number;
  /** What it waited for, when not for the member to join voice (see noteWait). */
  waitedFor?: WaitReason;
  /** Time until Discord took the first answer, and whether utils/ackGuard gave it. */
  ackMs?: number;
  ackSentMs?: number;
  autoAck?: boolean;
  /** What was asked for; kept only for a search that found nothing (`noResults`), a refused upload's type (`invalidFile`) or the voice permissions the bot lacked (`cantJoin`). */
  query?: string;
  now?: Date;
}): CommandBotEvent {
  const waitedMs = Math.max(0, Math.round(p.waitedMs ?? 0));
  const ev: CommandBotEvent = {
    kind: "command",
    ts: p.now ?? new Date(),
    guildId: p.guildId,
    userId: p.userId,
    command: p.command,
    ok: p.ok,
    durationMs: Math.max(0, Math.round(p.durationMs) - waitedMs)
  };
  if (p.subcommand) ev.subcommand = p.subcommand;
  const msg = p.ok ? undefined : truncate(errorMessage(p.error), MAX_MESSAGE);
  if (msg) ev.error = msg;
  const refused = truncate(p.refused, 60);
  if (refused) ev.refused = refused;
  const query = refused && QUERY_REFUSALS.has(refused) ? truncate(p.query, MAX_QUERY) : undefined;
  if (query) ev.query = query;
  if (waitedMs > 0) {
    ev.waitedMs = waitedMs;
    if (p.waitedFor) ev.waitedFor = p.waitedFor;
  }
  if (p.ackMs !== undefined) ev.ackMs = Math.round(p.ackMs);
  if (p.ackSentMs !== undefined) ev.ackSentMs = Math.round(p.ackSentMs);
  if (p.autoAck) ev.autoAck = true;
  return ev;
}

/**
 * Refusals a command answered itself ("join a voice channel first", "no
 * results"): the command still succeeds, so without this the telemetry
 * shows a working /play when the user got nothing. The command notes the
 * code on its interaction; the router takes it for the command event.
 * `query` = what was searched for, so a "no results" can be looked into
 * (commandEvent keeps it for that code only).
 */
const refusals = new WeakMap<object, string>();
const refusalQueries = new WeakMap<object, string>();
const MAX_QUERY = 100;

export function noteRefusal(interaction: object, code: string, query?: string): void {
  refusals.set(interaction, code);
  if (query) refusalQueries.set(interaction, query);
  else refusalQueries.delete(interaction);
}

export function takeRefusalQuery(interaction: object): string | undefined {
  const query = refusalQueries.get(interaction);
  refusalQueries.delete(interaction);
  return query;
}

export function takeRefusal(interaction: object): string | undefined {
  const code = refusals.get(interaction);
  refusals.delete(interaction);
  return code;
}

/**
 * Time a command spent waiting for its member rather than working: music
 * asked for from outside voice waits for the member to join a channel. The
 * command notes it on its interaction; the router hands it to `commandEvent`,
 * which leaves it out of the command's duration and records it apart.
 * `reason` "channel" = they were in a voice channel the bot may not enter,
 * and it waited for them to move or for the channel to let it in.
 */
const waits = new WeakMap<object, number>();
const waitReasons = new WeakMap<object, WaitReason>();

export function noteWait(interaction: object, ms: number, reason?: WaitReason): void {
  waits.set(interaction, (waits.get(interaction) ?? 0) + ms);
  if (reason) waitReasons.set(interaction, reason);
}

export function takeWaitReason(interaction: object): WaitReason | undefined {
  const reason = waitReasons.get(interaction);
  waitReasons.delete(interaction);
  return reason;
}

export function takeWait(interaction: object): number {
  const ms = waits.get(interaction) ?? 0;
  waits.delete(interaction);
  return ms;
}

export function trackEvent(p: {
  guildId: string;
  event: TrackEventType;
  title: string;
  author: string;
  url: string;
  source: string;
  trackDurationMs: number;
  requestedById?: string;
  reason?: string;
  error?: unknown;
  playedMs?: number;
  /** Ends only: how much of the time the song was on gave no sound (cuts the listener hears). */
  cutMs?: number;
  /** "start" only: how the song's audio was got (services/ytdlpStream). */
  fetched?: SongFetch;
  /** "stop" only: people in the voice channel when the music was stopped. */
  heardBy?: number;
  now?: Date;
}): TrackBotEvent {
  const ev: TrackBotEvent = {
    kind: "track",
    ts: p.now ?? new Date(),
    guildId: p.guildId,
    event: p.event,
    title: truncate(p.title, 200) ?? "",
    author: truncate(p.author, 120) ?? "",
    url: truncate(p.url, 500) ?? "",
    source: p.source || "unknown",
    trackDurationMs: Math.max(0, Math.round(p.trackDurationMs || 0))
  };
  if (p.requestedById) ev.requestedById = p.requestedById;
  if (p.reason) ev.reason = truncate(p.reason, 120);
  const msg = truncate(errorMessage(p.error), MAX_MESSAGE);
  if (msg) ev.error = msg;
  if (p.playedMs !== undefined) ev.playedMs = Math.max(0, Math.round(p.playedMs));
  if (p.cutMs !== undefined) ev.cutMs = Math.max(0, Math.round(p.cutMs));
  if (p.fetched) {
    ev.fetchMs = Math.max(0, Math.round(p.fetched.ms));
    ev.fetchedBy = p.fetched.by;
    if (p.fetched.why) ev.fetchWhy = p.fetched.why;
  }
  if (p.heardBy !== undefined) ev.heardBy = p.heardBy;
  return ev;
}

/**
 * How long a song played, from its start to `now`, capped at its length
 * (0 = live stream, not capped). Pauses are the caller's to take out, by
 * moving `startedAt` forward by the time the song sat paused.
 */
export function playedMs(startedAt: number | undefined, now: Date, trackDurationMs: number): number {
  if (!startedAt) return 0;
  const elapsed = Math.max(0, now.getTime() - startedAt);
  return trackDurationMs > 0 ? Math.min(elapsed, trackDurationMs) : elapsed;
}

export function guildEvent(p: {
  guildId: string;
  event: GuildEventType;
  name: string;
  memberCount: number;
  /** Quick-setup events only (`setup_applied` / `setup_undone`): the preset applied or undone. */
  preset?: string;
  /** Tip events only (`tip_shown` / `tip_followed`): the feature the tip taught. */
  feature?: string;
  /** `tip_followed` only: when the tip it answers was shown. */
  shownAt?: Date;
  /** `voice_lost` only: why the bot left its voice channel (services/voiceLoss). */
  reason?: VoiceLossCause;
  /** `voice_slow` only (services/voiceReady): where the connection was stuck, what was tried, time to ready (null = never). */
  slow?: SlowVoice;
  now?: Date;
}): GuildBotEvent {
  const ev: GuildBotEvent = {
    kind: "guild",
    ts: p.now ?? new Date(),
    guildId: p.guildId,
    event: p.event,
    name: truncate(p.name, 120) ?? "",
    memberCount: Math.max(0, p.memberCount || 0)
  };
  if (p.preset) ev.preset = p.preset;
  if (p.feature) ev.feature = p.feature;
  if (p.shownAt) ev.shownAt = p.shownAt;
  if (p.reason) ev.reason = p.reason;
  if (p.slow) {
    ev.stuck = truncate(p.slow.stuck, 40) ?? "";
    ev.resends = Math.max(0, Math.round(p.slow.resends));
    ev.rejoins = Math.max(0, Math.round(p.slow.rejoins));
    if (p.slow.readyMs !== null) ev.readyMs = Math.max(0, Math.round(p.slow.readyMs));
  }
  return ev;
}

export function errorEvent(p: {
  scope: ErrorScope;
  error: unknown;
  guildId?: string;
  command?: string;
  track?: string;
  now?: Date;
}): ErrorBotEvent {
  const ev: ErrorBotEvent = {
    kind: "error",
    ts: p.now ?? new Date(),
    scope: p.scope,
    message: truncate(errorMessage(p.error), MAX_MESSAGE) ?? "Unknown error"
  };
  if (p.error instanceof Error && p.error.stack) ev.stack = truncate(p.error.stack, MAX_STACK);
  if (p.guildId) ev.guildId = p.guildId;
  if (p.command) ev.command = p.command;
  if (p.track) ev.track = truncate(p.track, 200);
  return ev;
}

/**
 * The player panel (now playing card + buttons) could not be posted: what
 * Discord answered (its error code when it gave one) and the kind of channel
 * it was meant for, so a channel the bot cannot write in can be told apart
 * from a Discord outage. Before this only the container log said so.
 */
export function panelErrorEvent(p: { error: unknown; channel: string; guildId: string; now?: Date }): ErrorBotEvent {
  const code = (p.error as { code?: unknown } | null)?.code;
  const reason = `${errorMessage(p.error) ?? "Unknown error"}${typeof code === "number" || typeof code === "string" ? ` (${code})` : ""}`;
  return errorEvent({ scope: "player", error: `panel: ${reason} in ${p.channel}`, guildId: p.guildId, now: p.now });
}

/** A guess-the-song game that began, and where it was started from. */
export function gameEvent(p: Omit<GameBotEvent, "kind" | "ts" | "game" | "event"> & { now?: Date }): GameBotEvent {
  return {
    kind: "game",
    ts: p.now ?? new Date(),
    guildId: p.guildId,
    userId: p.userId,
    game: "guess",
    event: "start",
    source: p.source,
    rounds: p.rounds,
    genre: p.genre
  };
}

/** Somebody used the Pass, or one of its badge posts went out. */
export function passEvent(p: { event: PassBotEvent["event"]; guildId?: string | null; userId?: string; source?: string; now?: Date }): PassBotEvent {
  const ev: PassBotEvent = { kind: "pass", ts: p.now ?? new Date(), event: p.event };
  if (p.guildId) ev.guildId = p.guildId;
  if (p.userId) ev.userId = p.userId;
  if (p.source) ev.source = p.source;
  return ev;
}

/** A one-tap feedback card was posted ("asked"), or someone answered it ("answered"). */
export function feedbackEvent(p: Omit<FeedbackBotEvent, "kind" | "ts"> & { now?: Date }): FeedbackBotEvent {
  const ev: FeedbackBotEvent = { kind: "feedback", ts: p.now ?? new Date(), guildId: p.guildId, source: p.source, event: p.event };
  if (p.userId) ev.userId = p.userId;
  if (p.rating) ev.rating = p.rating;
  if (p.reason) ev.reason = truncate(p.reason, 40);
  return ev;
}
