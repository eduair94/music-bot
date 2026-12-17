import type { GuildQueue, Track } from "discord-player";
import type { Client, Guild, VoiceBasedChannel } from "discord.js";
import { linkedAccountsKeyConfigured } from "../../shared/linkedAccountsServer";
import { lastfmAvailable, lastfmConfig, scrobble, updateNowPlaying } from "../../shared/lastfmServer";
import type { ErrorScope } from "../../shared/types";
import { localeForGuild } from "../../utils/guildLocale";
import { i18n, runWithLocale } from "../../utils/i18n";
import { isAutoplayTrack } from "../autoplay";
import { DiscordPlayerService, type QueueMetadata } from "../discordPlayer";
import { TelemetryService } from "../telemetry";
import { errorEvent } from "../telemetry/events";
import { LISTENBRAINZ_MAX_BATCH, playingNow, submitListens } from "./listenbrainz";
import { listenbrainzAccounts } from "./listenbrainzStore";
import { Scrobbler, type ScrobblerDeps } from "./scrobbler";
import { markLastfmBroken, scrobblingSessions } from "./store";

/**
 * Scrobbling wired to the player: every song this bot plays is reported for
 * the linked people listening in its voice channel, to Last.fm and to
 * ListenBrainz (each person to the services they linked). Runs on every
 * instance (fleet and private bots too). Last.fm needs LASTFM_API_KEY,
 * LASTFM_API_SECRET and LINKED_ACCOUNTS_KEY; ListenBrainz only
 * LINKED_ACCOUNTS_KEY (each user brings their own token). Without them
 * nothing here runs. See scrobbler.ts for the rules.
 */

/** People who can hear the channel: not bots, not deafened (self or by the server). */
export function listenersIn(channel: VoiceBasedChannel | null | undefined): Set<string> {
  if (!channel) return new Set();
  return new Set(channel.members.filter((m) => !m.user.bot && !m.voice.deaf).map((m) => m.id));
}

/** The channel a queue plays in; after a /stop the queue has let go of it, the bot's own voice state still says. */
function channelOf(queue: GuildQueue): VoiceBasedChannel | null {
  return queue.channel ?? queue.guild?.members.me?.voice.channel ?? null;
}

/** At most one error event per kind of failure a minute, so a Last.fm outage doesn't flood `botevents`. */
const ERROR_EVENT_EVERY_MS = 60_000;

/** One service the songs go to: how to reach it, and what to say when a link breaks. */
interface ScrobbleTarget {
  /** For logs and error events. */
  name: string;
  scope: ErrorScope;
  /** i18n key of the private note sent when the service refuses a stored key. */
  brokenNotice: string;
  calls: Pick<ScrobblerDeps, "sessions" | "nowPlaying" | "scrobble" | "maxBatch">;
  markBroken(userId: string, sessionKey: string): Promise<boolean>;
}

/** The services this instance can scrobble to, from its env. */
function scrobbleTargets(): ScrobbleTarget[] {
  const targets: ScrobbleTarget[] = [];
  const config = lastfmConfig();
  if (config && lastfmAvailable()) {
    targets.push({
      name: "Last.fm",
      scope: "lastfm",
      brokenNotice: "lastfm.brokenNotice",
      calls: {
        sessions: scrobblingSessions,
        nowPlaying: (sessionKey, track) => updateNowPlaying(config, sessionKey, track),
        scrobble: (sessionKey, entries) => scrobble(config, sessionKey, entries)
      },
      markBroken: markLastfmBroken
    });
  }
  if (linkedAccountsKeyConfigured()) {
    targets.push({
      name: "ListenBrainz",
      scope: "listenbrainz",
      brokenNotice: "lastfm.listenbrainz.brokenNotice",
      calls: { sessions: listenbrainzAccounts.sessions, nowPlaying: playingNow, scrobble: submitListens, maxBatch: LISTENBRAINZ_MAX_BATCH },
      markBroken: listenbrainzAccounts.markBroken
    });
  }
  return targets;
}

let started = false;

export function startLastfmScrobbling(client: Client): boolean {
  if (started) return false;
  const targets = scrobbleTargets();
  if (targets.length === 0) return false;
  started = true;

  /** Where each listener was last heard, for the reconnect notice's language. */
  const lastGuild = new Map<string, Guild>();

  const scrobblers = targets.map((target) => {
    const lastErrorAt = new Map<string, number>();
    return new Scrobbler({
      ...target.calls,
      onSessionInvalid: async (userId, sessionKey) => {
        if (await target.markBroken(userId, sessionKey)) await tellBroken(client, userId, lastGuild.get(userId) ?? null, target.brokenNotice);
      },
      onError: (error, what) => {
        console.warn(`[${target.name}] ${what} failed:`, (error as Error)?.message ?? error);
        const now = Date.now();
        if (now - (lastErrorAt.get(what) ?? 0) < ERROR_EVENT_EVERY_MS) return;
        lastErrorAt.set(what, now);
        TelemetryService.getInstance().record(errorEvent({ scope: target.scope, error: `${what}: ${(error as Error)?.message ?? error}` }));
      },
      now: () => Date.now(),
      flushDelayMs: 2_000,
      retryDelayMs: 60_000
    });
  });

  const remember = (guild: Guild, ids: Iterable<string>) => {
    for (const id of ids) {
      lastGuild.delete(id);
      lastGuild.set(id, guild);
    }
    while (lastGuild.size > 5_000) lastGuild.delete(lastGuild.keys().next().value as string);
  };

  DiscordPlayerService.getInstance().onTrackEvent((queue, track, event, extra) => {
    const guild = queue.guild;
    if (!guild) return;
    const metadata = (queue.metadata || {}) as QueueMetadata;

    if (event === "start" || event === "resume") {
      const listeners = listenersIn(channelOf(queue));
      remember(guild, listeners);
      const start = {
        song: songOf(track),
        listeners,
        exclude: metadata.follow?.userId,
        chosenByUser: !isAutoplayTrack(track),
        alreadyPlayedMs: event === "resume" ? metadata.resumed?.fromMs : undefined,
        trackId: track.id
      };
      for (const scrobbler of scrobblers) void scrobbler.trackStarted(guild.id, start);
      return;
    }

    // A restart cuts the song but it comes back (a "resume") where it was: judge it then.
    if (event === "stop" && extra.reason === "restart") {
      for (const scrobbler of scrobblers) scrobbler.drop(guild.id);
      return;
    }
    const channel = channelOf(queue);
    // What was really heard: a song seeked forward (/seek, listen along joining mid-song) "finishes" early.
    const playedMs = extra.listenedMs ?? extra.playedMs ?? (event === "finish" ? track.durationMS : 0);
    const end = { playedMs, listeners: channel ? listenersIn(channel) : null, trackId: track.id };
    for (const scrobbler of scrobblers) void scrobbler.trackEnded(guild.id, end);
  });

  console.log(`[Scrobbling] ✅ ${targets.map((t) => t.name).join(" + ")} for linked listeners`);
  return true;
}

function songOf(track: Track) {
  return { title: track.title, author: track.author, durationMs: track.durationMS, raw: track.raw };
}

/** One private note that the link stopped working (best effort: DMs may be closed). */
async function tellBroken(client: Client, userId: string, guild: Guild | null, notice: string): Promise<void> {
  try {
    const locale = await localeForGuild(guild);
    const content = runWithLocale(locale, () => `⚠️ ${i18n.__(notice)}`);
    const user = await client.users.fetch(userId);
    await user.send({ content, allowedMentions: { parse: [] } });
  } catch {
    // DMs closed: /lastfm status and the site still say the link needs renewing.
  }
}
