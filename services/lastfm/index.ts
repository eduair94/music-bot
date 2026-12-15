import type { GuildQueue, Track } from "discord-player";
import type { Client, Guild, VoiceBasedChannel } from "discord.js";
import { lastfmAvailable, lastfmConfig, scrobble, updateNowPlaying } from "../../shared/lastfmServer";
import { localeForGuild } from "../../utils/guildLocale";
import { i18n, runWithLocale } from "../../utils/i18n";
import { isAutoplayTrack } from "../autoplay";
import { DiscordPlayerService, type QueueMetadata } from "../discordPlayer";
import { TelemetryService } from "../telemetry";
import { errorEvent } from "../telemetry/events";
import { Scrobbler } from "./scrobbler";
import { markLastfmBroken, scrobblingSessions } from "./store";

/**
 * Last.fm scrobbling wired to the player: every song this bot plays is
 * reported for the linked people listening in its voice channel. Runs on
 * every instance (fleet and private bots too) when LASTFM_API_KEY,
 * LASTFM_API_SECRET and LINKED_ACCOUNTS_KEY are set; otherwise nothing here
 * runs. See scrobbler.ts for the rules.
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

let started = false;

export function startLastfmScrobbling(client: Client): boolean {
  const config = lastfmConfig();
  if (started || !config || !lastfmAvailable()) return false;
  started = true;

  /** Where each listener was last heard, for the reconnect notice's language. */
  const lastGuild = new Map<string, Guild>();
  const lastErrorAt = new Map<string, number>();

  const scrobbler = new Scrobbler({
    sessions: scrobblingSessions,
    nowPlaying: (sessionKey, track) => updateNowPlaying(config, sessionKey, track),
    scrobble: (sessionKey, entries) => scrobble(config, sessionKey, entries),
    onSessionInvalid: async (userId, sessionKey) => {
      if (await markLastfmBroken(userId, sessionKey)) await tellBroken(client, userId, lastGuild.get(userId) ?? null);
    },
    onError: (error, what) => {
      console.warn(`[Last.fm] ${what} failed:`, (error as Error)?.message ?? error);
      const now = Date.now();
      if (now - (lastErrorAt.get(what) ?? 0) < ERROR_EVENT_EVERY_MS) return;
      lastErrorAt.set(what, now);
      TelemetryService.getInstance().record(errorEvent({ scope: "lastfm", error: `${what}: ${(error as Error)?.message ?? error}` }));
    },
    now: () => Date.now(),
    flushDelayMs: 2_000,
    retryDelayMs: 60_000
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
      void scrobbler.trackStarted(guild.id, {
        song: songOf(track),
        listeners,
        exclude: metadata.follow?.userId,
        chosenByUser: !isAutoplayTrack(track),
        alreadyPlayedMs: event === "resume" ? metadata.resumed?.fromMs : undefined,
        trackId: track.id
      });
      return;
    }

    // A restart cuts the song but it comes back (a "resume") where it was: judge it then.
    if (event === "stop" && extra.reason === "restart") {
      scrobbler.drop(guild.id);
      return;
    }
    const channel = channelOf(queue);
    // What was really heard: a song seeked forward (/seek, listen along joining mid-song) "finishes" early.
    const playedMs = extra.listenedMs ?? extra.playedMs ?? (event === "finish" ? track.durationMS : 0);
    void scrobbler.trackEnded(guild.id, { playedMs, listeners: channel ? listenersIn(channel) : null, trackId: track.id });
  });

  console.log("[Last.fm] ✅ Scrobbling for linked listeners");
  return true;
}

function songOf(track: Track) {
  return { title: track.title, author: track.author, durationMs: track.durationMS, raw: track.raw };
}

/** One private note that the link stopped working (best effort: DMs may be closed). */
async function tellBroken(client: Client, userId: string, guild: Guild | null): Promise<void> {
  try {
    const locale = await localeForGuild(guild);
    const content = runWithLocale(locale, () => `⚠️ ${i18n.__("lastfm.brokenNotice")}`);
    const user = await client.users.fetch(userId);
    await user.send({ content, allowedMentions: { parse: [] } });
  } catch {
    // DMs closed: /lastfm status and the site still say the link needs renewing.
  }
}
