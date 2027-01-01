import { AttachmentExtractor, SpotifyExtractor } from "@discord-player/extractor";
import { ytdlpJson, type YouTubeAccess } from "./ytdlpJson";
import { type ExtractorInfo, type ExtractorSearchContext, GuildQueue, Player, Playlist, QueryType, QueueRepeatMode, SearchQueryType, SearchResult, Track, TrackSkipReason } from "discord-player";
import { bridgeLink, BridgedSong, BridgeResult, spotifyPodcast, type SpotifyPodcast, spotifySearchWords, unplayableBridgeLink, ytSearchUrl } from "./linkBridge";
import { YoutubeiExtractor } from "discord-player-youtubei";
import { ActionRowBuilder, type ButtonBuilder, ChannelType, Client, GuildMember, TextChannel, User } from "discord.js";
import type { IGuildSettings } from "../models/GuildSettings";
import fs from "fs";
import { Readable } from "stream";
import { localeForGuild } from "../utils/guildLocale";
import { i18n, runWithLocale } from "../utils/i18n";
import { isHttpUrl } from "../utils/format";
import { linkedStats, stay247Of } from "../utils/instance";
import { listenersIn } from "../utils/queue";
import { normalizeYouTubeQuery } from "../utils/youtubeUrl";
import { clearPlacement, markPlacement, planPlacement } from "../utils/queueOrder";
import { applyAudioProfile } from "./audioEncoder";
import { reportButton } from "./feedback/open";
import { GuildSettingsService } from "./guildSettings";
import { onFirstPlay } from "./growth/acquisition";
import { endSession } from "./growth/nudge";
import { noteSessionListen, noteSessionStart } from "./session/log";
import { maybeTip } from "./tips/tips";
import { TelemetryService } from "./telemetry";
import { fastPlayerClients, openYtDlpStream, ytdlpAttempts, type SongFetch, type Twin } from "./ytdlpStream";
import { isSameRecording, resolveAlternative, resolveSong, songForWords, songFromVideoTitle, songsByArtist, SongMatch, SongQuery, videoIdOf } from "./songMatch";
import { RemoteAhead, remoteEnabled } from "./youtubeRemote";
import { CHANNEL_SONGS, listingEntries, topicArtist, youTubePageOf, type YouTubePage } from "./youtubeChannel";
import { listMix } from "./youtubeMix";
import { askYtDlpForVideo, findYouTubeVideo, searchYouTubeWithin, withTimeout, type YouTubeRefusal } from "./youtubeSearch";
import { episodeSearchWords, pickEpisodeVideo, type PodcastEpisode } from "./podcasts/youtubeEpisode";
import { fitsLengthLimit, hasOwnExtractor, lengthRefusal, sourceSearchEngine, unknownLengthKind } from "./sourceQueries";
import { StationExtractor } from "./stations/extractor";
import { PodcastExtractor } from "./podcasts/extractor";
import { SiteExtractor } from "./sites/extractor";
import { classifySiteUrl, SITE_LABELS } from "./sites/sites";
import { isSoundCloudUrl, PipedSoundCloudExtractor, plainSoundCloudLink, SOUNDCLOUD_AUDIO_FORMAT, soundCloudSong } from "./soundcloud";
import { WebAudioExtractor } from "./webAudio/extractor";
import { replayStationsLive } from "./stations/liveReplay";
import { errorEvent, guildEvent, playedMs, trackEvent } from "./telemetry/events";
import { judgeVoiceLoss, watchVoiceConnection } from "./voiceLoss";
import { guardVoiceReady, keepQueueOnFreshJoin } from "./voiceReady";
import type { TrackEventType } from "../shared/types";

/**
 * Extended metadata interface for queue
 * Used to store additional state that discord-player doesn't track properly
 */
/**
 * In-memory headroom between yt-dlp and FFmpeg, in bytes.  8MB is roughly
 * eight minutes of the ~130kbps Opus stream we select, so most tracks are
 * downloaded in full before playback ever reaches for the tail.  Costs at
 * most this much per concurrently playing guild.  Override with
 * YTDLP_BUFFER_MB.
 */
const YTDLP_BUFFER_BYTES = Math.max(1, Number(process.env.YTDLP_BUFFER_MB) || 8) * 1024 * 1024;

/**
 * discord-player's attachment extractor, which looks up only files this bot
 * wrote to its own disk (generated speech). For a web link it would fetch
 * any address it is given, private ones included; those are looked up by
 * WebAudioExtractor, which fetches public addresses only (utils/safeFetch.ts).
 * It still streams the tracks built with a known audio address (the guess
 * game's previews).
 */
class LocalFileExtractor extends AttachmentExtractor {
  public static identifier = AttachmentExtractor.identifier;

  public async handle(query: string, context: ExtractorSearchContext): Promise<ExtractorInfo> {
    return context.type === QueryType.FILE ? super.handle(query, context) : this.createResponse();
  }
}

/**
 * The search engine for a query: one of Bypass's own extractors when it
 * plays the query alone (stations, podcasts, yt-dlp sites, direct links:
 * services/sourceQueries.ts), any extractor for other links, else `fallback`.
 */
function searchEngineFor(query: string, fallback: SearchQueryType): SearchQueryType {
  return (sourceSearchEngine(query) as SearchQueryType | null) ?? (isHttpUrl(query) ? QueryType.AUTO : fallback);
}

/**
 * A pasted link without its share parameters, in the form its extractor
 * reads; a link to a service's search page becomes the words searched for.
 * Other text unchanged.
 */
async function plainLink(query: string): Promise<string> {
  return spotifySearchWords(query) ?? plainSoundCloudLink(normalizeYouTubeQuery(query));
}

/**
 * What the player does with text its resolver does not recognise: it searches
 * YouTube for it. Right for words; a link to a page nobody can play (Spotify's
 * home, a SoundCloud profile) got a random song that way, so a link goes to
 * the extractors as it is.
 */
function unknownQueryType(query: string): typeof QueryType.ARBITRARY | undefined {
  return isHttpUrl(query) ? QueryType.ARBITRARY : undefined;
}

/** One entry of a yt-dlp --flat-playlist listing. */
export interface PlaylistEntry {
  id: string;
  title: string;
  duration: number | null;
  uploader: string | null;
  /** Streaming right now. */
  live?: boolean;
}

export interface QueueMetadata {
  /** The text channel where commands are sent */
  channel?: TextChannel;
  /**
   * The last song that started, for when queue.currentTrack is empty (the
   * queue ended): what "now playing" falls back to and what autoplay goes on
   * from. Guess-the-song previews are not songs and never land here.
   */
  currentTrack?: Track;
  /**
   * The audio tier this queue is entitled to, in kbps (128 free; 320 for
   * premium servers, Patreon members, voters and support-server boosters).
   * Raised, never lowered, when someone with a higher tier adds a song.
   */
  audioBitrate?: number;
  /** What the Opus encoder is really sending, in kbps (services/audioEncoder.ts). */
  encodedKbps?: number;
  /** Queue related tracks when the queue runs out */
  autoplay?: boolean;
  /** YouTube ids autoplay already used in this session (no repeats) */
  autoplaySeen?: Set<string>;
  /** /radio session steering autoplay: anchors, station, AI prompt (services/radio.ts) */
  radio?: import("./radio").RadioSession;
  /** 24/7: never leave on empty/end/stop */
  stay247?: boolean;
  /**
   * The queue is playing a guess-the-song game (services/guessGame.ts). Set
   * when the game creates (or takes over) the queue. While set, nothing may
   * reveal what is playing: no player panel, no voice channel status, no
   * autoplay, no play history/telemetry/dashboard track info, and the leave
   * timers stay off between rounds.
   */
  guessGame?: boolean;
  /**
   * The song that started and has not finished, skipped or failed yet, with
   * its start time. If the queue is deleted while it is set (/stop, everyone
   * left, kicked from voice) the song gets a "stop" event instead of none.
   */
  openTrack?: OpenTrack;
  /**
   * The song that just ended before its time (a skip, a failed stream). The
   * player still reports it as finished (a moment later, or at once when it
   * was not playing); that report is not a song played to its end.
   */
  endedEarly?: Track;
  /**
   * The song a restart cut, back from `fromMs` (services/resume). Its start
   * is the same play continuing: not counted or added to the history again.
   * `paused`: someone had paused it, so it is paused again as soon as it starts.
   */
  resumed?: { track: Track; fromMs: number; paused?: boolean };
  /** This session came back after the bot crashed: how many times in a row, and when (services/resume). */
  crashed?: { times: number; at: number };
  /** The bot is shutting down and this session is saved to come back (services/resume). */
  restarting?: boolean;
  /**
   * /follow plays along with this member's own Spotify (services/follow).
   * While set, autoplay stays off and the queue doesn't leave when a song
   * ends: the next song comes from Spotify.
   */
  follow?: { userId: string };
}

/** See DiscordPlayerService.onTrackEvent. */
export type TrackLifecycleListener = (
  queue: GuildQueue,
  track: Track,
  event: TrackEventType,
  extra: {
    playedMs?: number;
    reason?: string;
    /** A "finish": how long it really played since it started, without pauses (less than the song after a seek forward). */
    listenedMs?: number;
  }
) => void;

/** A song that started and is not over yet (QueueMetadata.openTrack). */
interface OpenTrack {
  track: Track;
  startedAt: number;
  /** Where it plays: the queue no longer says when it reports its end. */
  channel?: GuildQueue["channel"];
  /** When the pause it is in began. */
  pausedAt?: number;
  /** The time it has sat paused, without the pause it is in. */
  pausedMs?: number;
  /**
   * The audio it plays from, which counts the sound it gave. Gone once the
   * player prepares other audio (a seek, an effect, "previous"): this one stops
   * counting while the song is still open.
   */
  resource?: { playbackDuration: number };
}

/** The time since the open song started, without its pauses. */
function timeOn(open: OpenTrack): number {
  const now = Date.now();
  return now - open.startedAt - (open.pausedMs ?? 0) - (open.pausedAt ? now - open.pausedAt : 0);
}

/** How long the open song has played: the time it has been on, up to its length. */
function playedSoFar(open: OpenTrack): number {
  const now = Date.now();
  return playedMs(now - timeOn(open), new Date(now), open.track.durationMS);
}

/**
 * How much of the time the song was on gave no sound: the player sends silence
 * when the next piece of audio is late, and the listener hears a cut
 * (undefined: the song did not play from one piece of audio throughout).
 */
function cutSoFar(open: OpenTrack | undefined): number | undefined {
  if (!open?.resource) return undefined;
  return Math.max(0, timeOn(open) - open.resource.playbackDuration);
}

/** Streams to look through for the one a channel has live: it is listed first, after any still to come. */
const LIVE_LOOKUP = 10;

/** A song over sooner than this gave no sound… */
const SILENT_END_MS = 1000;
/** …unless there was hardly more of it to play (a jingle, the last seconds after a restart). */
const SILENT_MIN_SONG_MS = 10_000;
/** One notice per session in this long: a list of songs without sound runs through several a second. */
const SILENT_NOTICE_EVERY_MS = 30_000;

/**
 * Whether a song the player reports as finished never sounded: its audio
 * ended as it started, with `expectedMs` of it to play. FFmpeg crashing or
 * finding no audio looks like that to the player, which reports no error.
 */
export function endedInSilence(listenedMs: number, expectedMs: number): boolean {
  return listenedMs < SILENT_END_MS && expectedMs > SILENT_MIN_SONG_MS;
}

/** Whether `track` starting now is the song a restart cut coming back (see QueueMetadata.resumed). */
export function isResumedStart(queue: GuildQueue | null | undefined, track: Track | null | undefined): boolean {
  const resumed = (queue?.metadata as QueueMetadata | null | undefined)?.resumed;
  return Boolean(resumed && track && resumed.track === track);
}

/** Whether a guess-the-song game owns this queue (see QueueMetadata.guessGame). */
export function isGuessGameQueue(queue: GuildQueue | null | undefined): boolean {
  return Boolean((queue?.metadata as QueueMetadata | null | undefined)?.guessGame);
}

/**
 * Whether the queue has a song on: playing, paused, or loaded and waiting for
 * its first sound. A queue that is only kept open (24/7, or a finished one
 * about to leave) has none. Neither has one whose first song is not loaded
 * yet: the player knows nothing of a song until it has its stream. YouTube,
 * matched songs and uploaded files get theirs at once: joining voice is not
 * waited for, except on a stage, where the bot first asks to speak.
 * SoundCloud, and a Spotify song the matcher did not find, ask the network
 * first.
 */
export function hasSongOn(queue: GuildQueue): boolean {
  return Boolean(queue.currentTrack || queue.node.isPlaying());
}

/**
 * Why a queue that was just deleted went away. The queue has let go of its
 * voice channel by then, so this goes by the bot's own voice state: out of
 * voice, it was disconnected; still there with nobody to play for, everyone
 * left (discord-player deletes the queue before it emits emptyChannel);
 * otherwise someone stopped it.
 */
export function stopReason(queue: GuildQueue): "stopped" | "emptyChannel" | "disconnect" {
  const channel = queue.guild?.members.me?.voice.channel;
  if (!channel) return "disconnect";
  return listenersIn(channel) === 0 ? "emptyChannel" : "stopped";
}

/**
 * Whether discord-player has the queue paused because everyone left its voice
 * channel. It notes that in a private flag and resumes by it when someone
 * joins, so a song that starts meanwhile must be paused under the same flag.
 */
function isPausedForEmptyChannel(queue: GuildQueue): boolean {
  return Reflect.get(queue, "__pausedOnEmpty") === true && listenersIn(queue.channel) === 0;
}

/**
 * Make a skip or stop of `track` take effect now. The player drops a song by
 * playing a moment of silence to its end, and a song that is paused or still
 * loading never plays it: the paused one would stay until someone pressed
 * resume, the loading one for good, with every later /play queued behind it.
 */
function endDroppedSong(queue: GuildQueue, track: Track | null | undefined): void {
  if (queue.node.isPlaying()) return;
  const audioPlayer = queue.dispatcher?.audioPlayer;
  if (!queue.node.isIdle()) {
    audioPlayer?.stop(true);
    return;
  }
  const waiting = queue.dispatcher?.audioResource;
  if (waiting) {
    // Idle with a song loaded: the bot is still joining the voice channel, and
    // the player would start the song once it is in. Its stream is ended here;
    // the player then refuses it and moveOnFromDeadSong takes over.
    if (!waiting.ended) waiting.playStream.destroy();
    return;
  }
  // Idle with nothing loaded: the song's stream is still being fetched, and
  // the player would start the song when it arrives. It is ended the moment
  // the player takes it, before any of it plays (and once the player is done
  // changing state, not from inside that change).
  if (!track || !audioPlayer) return;
  audioPlayer.once("stateChange", () =>
    queueMicrotask(() => {
      const state = audioPlayer.state;
      if ("resource" in state && state.resource.metadata === track) audioPlayer.stop(true);
    })
  );
}

/** What the player says when asked to play a stream that is over. */
const STREAM_ALREADY_ENDED = /already ended/i;

/**
 * Whether a queue error is the player refusing a song this service already
 * recorded as ended early (skipped, stopped or failed before the bot was in
 * the voice channel): how the queue gets past it, not a failure of its own.
 */
function isRefusalOfEndedSong(queue: GuildQueue, error: Error): boolean {
  const resource = queue.dispatcher?.audioResource;
  const endedEarly = (queue.metadata as QueueMetadata | null | undefined)?.endedEarly;
  return Boolean(resource?.ended && endedEarly && resource.metadata === endedEarly && STREAM_ALREADY_ENDED.test(error.message));
}

/**
 * Get the queue past a song whose stream died while the bot was still joining
 * the voice channel. Once connected, the player refuses the dead stream with
 * an error and stops there: nothing plays and the songs behind it wait. Asked
 * to play that stream again, it reports the song finished and moves on.
 */
function moveOnFromDeadSong(queue: GuildQueue): void {
  const dispatcher = queue.dispatcher;
  const resource = dispatcher?.audioResource;
  if (!dispatcher || !resource?.ended || !queue.node.isIdle()) return;
  void dispatcher.playStream(resource);
  // As the player itself does once a song is over: the dead stream is dealt with.
  dispatcher.audioResource = null;
}

/**
 * Whether the queue is stuck on a voice connection that never got ready: the
 * player gave up waiting for it (after `connectionTimeout`, with an
 * AbortError, or earlier when the connection itself errored) and kept the song
 * it was about to play loaded, never handed to the audio player. The queue
 * then counts as playing while nothing sounds, and every later /play only
 * queues behind it (prod 12-15 and 12-18: two servers silent for 18 h and for
 * good, after 8 and 26 commands, /stop and /clear included).
 */
export function isVoiceNeverReady(queue: GuildQueue): boolean {
  const dispatcher = queue.dispatcher as { audioResource?: { ended?: boolean } | null; audioPlayer?: { state?: { status?: string } } } | null | undefined;
  const status = (queue.connection as { state?: { status?: string } } | null | undefined)?.state?.status;
  return (
    Boolean(dispatcher?.audioResource && !dispatcher.audioResource.ended) &&
    dispatcher?.audioPlayer?.state?.status === "idle" &&
    status !== undefined &&
    status !== "ready"
  );
}

/**
 * Call off a seek or effect change whose new download failed. Those play the
 * song again through a new stream, and until that stream plays the player
 * ignores the end of a song: left with a dead stream it goes idle and stays
 * there, the songs behind it waiting. Once the switch is called off, the end
 * of the dead stream counts and the queue moves on.
 */
function abandonDeadReplay(queue: GuildQueue): void {
  if (queue.isTransitioning() && queue.dispatcher?.audioResource?.ended) queue.setTransitioning(false);
}

export type PlayErrorCode = "noResults" | "tooLong" | "unknownLength" | "duplicate" | "queueFull";

/** Longest wait for yt-dlp's search for a podcast episode: someone is waiting for an answer. */
const EPISODE_SEARCH_MS = 10_000;

/** A user-facing refusal from the play pipeline (mapped to a localized message). */
export class PlayError extends Error {
  constructor(public readonly code: PlayErrorCode, public readonly detail: Record<string, string | number> = {}) {
    super(code);
    this.name = "PlayError";
  }
}

/** A link whose service said why it has nothing (a private Spotify playlist) is refused with that reason. */
function refuseBridged(bridged: BridgeResult | null, query: string): void {
  if (bridged?.kind === "refused") throw new PlayError("noResults", { query, reason: bridged.reason });
}

export interface PlayOptions {
  /** Who asked; shown on the player panel and in the queue. */
  requestedBy?: User | null;
  /** Insert at the front of the queue instead of the end. */
  next?: boolean;
  /** Search engine for plain-text queries (default: YouTube). */
  searchEngine?: SearchQueryType;
  /** Skip the per-server max song duration (premium). */
  ignoreDurationLimit?: boolean;
  /** Queue ahead of the plain songs still waiting (the Founder priority queue, utils/queueOrder). */
  priority?: boolean;
  /** The query is a file this bot wrote to its own disk (generated speech); see `isLocalFileQuery`. */
  localFile?: boolean;
  /**
   * The song is already known (listen along reads it from Spotify): it is
   * matched on YouTube Music when it plays, like a Spotify link, without
   * looking the query up. Extra fields (artists, album) stay on `track.raw`.
   */
  song?: BridgedSong;
}

/**
 * Whether a play request names a file on the bot's own disk. Only the code
 * that made the file can say so: what a member types is searched for, never
 * opened as a path, even when the words name a file that is there.
 */
export function isLocalFileQuery(query: string, options: Pick<PlayOptions, "localFile">): boolean {
  if (!options.localFile || isHttpUrl(query)) return false;
  return fs.existsSync(query) && fs.statSync(query).isFile();
}

export interface PlayResult {
  track: Track;
  queue: GuildQueue;
  searchResult: SearchResult;
  playlist: Playlist | null;
  /** Tracks actually added (playlists may be trimmed by duration/size limits). */
  added: number;
  /** 1-based queue position of the first added track; 0 = playing now. */
  position: number;
  /**
   * Set when a playlist had more songs than the room left in the queue
   * (`playlistLimit`): `total` is how many it had when the source said so,
   * null when the listing stopped at the room left.
   */
  overflow?: { total: number | null };
}

/**
 * Where new songs went: `queue` when they were put into the running queue at
 * their place, null when the normal path (player.play) is to start or append
 * them. `position` is the first one's 1-based place either way (0 = starts now).
 */
interface Placed {
  queue: GuildQueue | null;
  position: number;
}

/**
 * The player's options. The query cache is off: it hands every request for a
 * link the Track object from the first one, for hours, so one add's requester
 * and marks (priority, play next: utils/queueOrder) would show on every other
 * add of that link, in any server. The price is a fresh lookup for a link
 * played again, the same as its first play.
 */
export const PLAYER_OPTIONS = {
  skipFFmpeg: false, // We need FFmpeg for transcoding
  queryCache: null,
} as const;

/** Extract the 11-char YouTube video id from a URL, if any. */
export function youTubeVideoId(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be") return parsed.pathname.slice(1, 12) || null;
    if (parsed.hostname.endsWith("youtube.com")) {
      const v = parsed.searchParams.get("v");
      if (v) return v.slice(0, 11);
      const shorts = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/);
      if (shorts) return shorts[1];
    }
  } catch {
    /* not a URL */
  }
  return null;
}

/**
 * DiscordPlayerService - Manages the discord-player instance
 * 
 * This service provides ultra-fast music playback by using:
 * - discord-player framework for queue and player management
 * - discord-player-youtubei for fast YouTube streaming
 * - Built-in SoundCloud and Spotify extractors
 * 
 * Benefits:
 * - Instant playback (no yt-dlp process spawning)
 * - Automatic queue management
 * - Native Discord voice integration
 * - 64+ audio filters built-in
 * - Proper Opus streaming
 */
export class DiscordPlayerService {
  private static instance: DiscordPlayerService;
  private player: Player | null = null;
  private initialized = false;
  /** How this server's yt-dlp runs reach YouTube (set in initialize()). */
  private youTubeAccess: YouTubeAccess = { cookies: false };
  /** The data API's copies of songs, fetched before their turn while YouTube refuses this server. */
  private readonly remote = new RemoteAhead();
  /** The stream failure last reported for a queue (see the "error" listener). */
  private readonly reportedFailures = new WeakMap<GuildQueue, string>();
  /** A song that got an effect while it loaded: its first audio is replaced soon after it starts. */
  private readonly replayedEarly = new WeakMap<GuildQueue, Track>();
  /** When a queue was last told of a song without sound (see noteSilentSong). */
  private readonly silentNotices = new WeakMap<GuildQueue, number>();
  /** Who hears of every song's start and end (see onTrackEvent). */
  private readonly trackListeners = new Set<TrackLifecycleListener>();

  private constructor() {}

  /**
   * Get the singleton instance
   */
  public static getInstance(): DiscordPlayerService {
    if (!this.instance) {
      this.instance = new DiscordPlayerService();
    }
    return this.instance;
  }

  /**
   * Initialize the discord-player with all extractors
   * Should be called once when the bot starts
   */
  public async initialize(client: Client): Promise<void> {
    if (this.initialized) {
      console.log("[DiscordPlayer] Already initialized");
      return;
    }

    console.log("[DiscordPlayer] 🎵 Initializing discord-player...");

    // Create the player instance
    this.player = new Player(client, PLAYER_OPTIONS);
    keepQueueOnFreshJoin(this.player as unknown as Parameters<typeof keepQueueOnFreshJoin>[0]);

    // Check if cookies file exists and is a real non-empty file
    const hasCookies = fs.existsSync("./cookies.txt") 
      && fs.statSync("./cookies.txt").isFile() 
      && fs.statSync("./cookies.txt").size > 0;
    if (hasCookies) {
      console.log("[DiscordPlayer] 🍪 Found cookies.txt, will use for YouTube authentication");
    } else {
      console.log("[DiscordPlayer] ⚠️ No cookies.txt found – YouTube may throttle requests (slow loading / AbortError)");
    }

    // Custom stream function that uses yt-dlp for reliable streaming
    // (services/ytdlpStream.ts: fast YouTube client set first, yt-dlp's
    // defaults as fallback, in-memory buffer). It returns the stream at once:
    // discord-player pipes it into FFmpeg while the voice connection is being
    // established, so any wait here lets connectionTimeout fire first.
    const playerClient = fastPlayerClients();
    this.youTubeAccess = { cookies: hasCookies, playerClient };
    const createYtDlpStream = async (track: Track): Promise<Readable> => {
      console.log(`[DiscordPlayer] 🎧 Creating yt-dlp stream for: ${track.title}`);
      console.log(`[DiscordPlayer] 🔗 Track URL: ${track.url}`);
      if (!track.url) {
        throw new Error(`Track has no URL: ${track.title}`);
      }
      if (process.env.PLAYER_DEBUG) {
        console.log(`[DiscordPlayer] 🛠️ yt-dlp args: ${ytdlpAttempts(track.url, hasCookies, playerClient).map((a) => a.join(" ")).join(" || ")}`);
      }
      // discord-player brings a second Node stream type into the dependency
      // graph; the objects are runtime-compatible.
      return openYtDlpStream(DiscordPlayerService.needsMatch(track) ? () => this.matchTrack(track) : track.url, {
        cookies: hasCookies,
        playerClient,
        format: isSoundCloudUrl(track.url) ? SOUNDCLOUD_AUDIO_FORMAT : undefined,
        highWaterMark: YTDLP_BUFFER_BYTES,
        label: track.title,
        // Our data API fetches with its own signed-in accounts, PO tokens and
        // proxies: the way through when YouTube blocks this box's requests. It
        // only knows YouTube, where a SoundCloud song's other upload is too.
        remote: remoteEnabled()
          ? (source) => (isSoundCloudUrl(source) ? Promise.reject(new Error("the data API has no SoundCloud")) : this.remote.audioUrl(source))
          : undefined,
        onBotCheck: () => this.remote.noteBotCheck(),
        onFirstAudio: (fetched) => this.fetched.set(track, fetched),
        alternate: (failedUrl) => this.alternateFor(track, failedUrl),
        twin: (failedUrl) => this.twinFor(track, failedUrl),
      }) as unknown as Readable;
    };

    // Register YoutubeiExtractor with custom stream function using yt-dlp
    try {
      await this.player.extractors.register(YoutubeiExtractor, {
        // Stream options for metadata fetching
        // NOTE: these apply to the extractor's own streaming path, which
        // createStream below replaces — the buffer that matters for
        // playback is YTDLP_BUFFER_BYTES inside createYtDlpStream.
        streamOptions: {
          useClient: "IOS",
          highWaterMark: 1024 * 1024 * 10,
        },
        // Use our custom yt-dlp stream function for reliable streaming
        createStream: createYtDlpStream,
      });
      console.log("[DiscordPlayer] ✅ YoutubeiExtractor registered (with yt-dlp streaming)");
    } catch (error) {
      console.error("[DiscordPlayer] ❌ Failed to register YoutubeiExtractor:", error);
    }

    // Register SoundCloud extractor
    try {
      await this.player.extractors.register(PipedSoundCloudExtractor.withStream(createYtDlpStream), {});
      console.log("[DiscordPlayer] ✅ SoundCloudExtractor registered (with yt-dlp streaming)");
    } catch (error) {
      console.error("[DiscordPlayer] ⚠️ SoundCloudExtractor registration failed:", error);
    }

    // Register Spotify extractor (bridges to YouTube)
    try {
      await this.player.extractors.register(SpotifyExtractor, {});
      console.log("[DiscordPlayer] ✅ SpotifyExtractor registered");
    } catch (error) {
      console.error("[DiscordPlayer] ⚠️ SpotifyExtractor registration failed:", error);
    }

    // Files on this bot's own disk (generated speech); web links are WebAudioExtractor's (below).
    try {
      await this.player.extractors.register(LocalFileExtractor, {});
      console.log("[DiscordPlayer] ✅ LocalFileExtractor registered");
    } catch (error) {
      console.error("[DiscordPlayer] ⚠️ LocalFileExtractor registration failed:", error);
    }

    // Internet radio stations and podcast episodes (bypass-station: / bypass-podcast: queries,
    // services/sourceQueries.ts): plain HTTP audio, no yt-dlp.
    try {
      await this.player.extractors.register(StationExtractor, {});
      await this.player.extractors.register(PodcastExtractor, { highWaterMark: YTDLP_BUFFER_BYTES });
      console.log("[DiscordPlayer] ✅ Station and podcast extractors registered");
    } catch (error) {
      console.error("[DiscordPlayer] ⚠️ Station/podcast extractor registration failed:", error);
    }

    // Bandcamp, Vimeo, Twitch, Mixcloud, Newgrounds (yt-dlp, services/sites) and direct
    // links to audio files, radio streams and M3U / PLS playlists (services/webAudio).
    try {
      await this.player.extractors.register(SiteExtractor, { highWaterMark: YTDLP_BUFFER_BYTES });
      await this.player.extractors.register(WebAudioExtractor, { highWaterMark: YTDLP_BUFFER_BYTES });
      console.log("[DiscordPlayer] ✅ Site and web audio extractors registered");
    } catch (error) {
      console.error("[DiscordPlayer] ⚠️ Site/web audio extractor registration failed:", error);
    }

    // Log all registered extractors for debugging
    const registeredExtractors = Array.from(this.player.extractors.store.keys());
    console.log(`[DiscordPlayer] 📋 Registered extractors: ${registeredExtractors.length > 0 ? registeredExtractors.join(', ') : 'NONE!'}`);
    
    if (registeredExtractors.length === 0) {
      console.error("[DiscordPlayer] ❌ WARNING: No extractors registered! Playback will fail.");
    }

    // Set up event listeners for debugging
    this.setupEventListeners();

    this.initialized = true;
    console.log("[DiscordPlayer] ✅ Initialization complete!");
  }

  /**
   * Get the log channel for a guild
   * Priority: 1) Configured log channel, 2) "bot-commands" channel, 3) null (no logging)
   * If logChannelId is "disabled", always return null (no logging)
   */
  private async getLogChannel(queue: GuildQueue): Promise<TextChannel | null> {
    const guild = queue.guild;
    if (!guild) return null;

    const settingsService = GuildSettingsService.getInstance();
    
    // Check for configured log channel
    const logChannelId = await settingsService.getLogChannelId(guild.id);
    
    // If explicitly disabled, don't log
    if (logChannelId === "disabled") {
      return null;
    }
    
    if (logChannelId) {
      const configuredChannel = guild.channels.cache.get(logChannelId);
      if (configuredChannel && configuredChannel.type === ChannelType.GuildText) {
        return configuredChannel as TextChannel;
      }
    }
    
    // Fall back to "bot-commands" channel
    const botCommandsChannel = guild.channels.cache.find(
      (channel) => channel.type === ChannelType.GuildText && channel.name === "bot-commands"
    );
    
    if (botCommandsChannel) {
      return botCommandsChannel as TextChannel;
    }
    
    // No log channel found - don't log
    return null;
  }

  /**
   * Set up event listeners for the player
   */
  private setupEventListeners(): void {
    if (!this.player) return;

    const debug = process.env.PLAYER_DEBUG
      ? (...args: unknown[]) => console.log("[DiscordPlayer] [DEBUG]", ...args)
      : () => {};

    // A seek or an effect replays a live station from the live edge (services/stations/liveReplay.ts).
    this.player.events.on("queueCreate", (queue: GuildQueue) => replayStationsLive(queue));

    // discord-player 7.2 drops the disable flags when a preset is missing.
    // FiltersChain then adds reverb and compression to every sample. Supply
    // neutral presets so the dispatcher passes both flags through. Keep the
    // volume stage and FFmpeg effects, but skip the 15-band EQ when flat.
    this.player.events.on("willPlayTrack", (queue, track, { dispatcherConfig: audio, playerConfig }, done) => {
      // The audio of the song that is on stops before its end is reported: it
      // starts again from new audio (a seek, an effect), or "previous" loads another song.
      const open = (queue.metadata as QueueMetadata | null | undefined)?.openTrack;
      if (open) open.resource = undefined;
      // An effect chosen while the song still loads changes its audio just after it starts.
      if (playerConfig?.transitionMode && open?.track !== track) this.replayedEarly.set(queue, track);
      if (audio.disableCompressor) {
        audio.compressor ??= { threshold: 0, ratio: 1, attack: 20, release: 100, makeupGain: 0, kneeWidth: 0 };
      }
      if (audio.disableReverb) {
        audio.reverb ??= { roomSize: 0, damping: 0, wetLevel: 0, dryLevel: 1 };
      }
      if (!audio.eq?.some(band => band.gain !== 0)) audio.disableEqualizer = true;
      done();
    });

    // Track start event
    this.player.events.on("playerStart", async (queue: GuildQueue, track: Track) => {
      const metadata = (queue.metadata || {}) as QueueMetadata;
      queue.metadata = metadata;

      // Guess-the-song previews: no stats, telemetry or log line naming the song.
      if (metadata.guessGame) {
        debug("guess game round started in", queue.guild?.id);
        return;
      }

      // "Previous" plays a song over the one playing, and the player reports
      // no end for the song it cut: it ends here, with the time it played.
      const cut = metadata.openTrack;
      if (cut) this.recordCutShort(queue, cut.track, "skip", { reason: "replaced" });

      metadata.currentTrack = track;
      const resource = this.replayedEarly.get(queue) === track ? undefined : (queue.dispatcher?.audioResource ?? undefined);
      this.replayedEarly.delete(queue);
      metadata.openTrack = { track, startedAt: Date.now(), channel: queue.channel, resource };
      // Its place in the line is used up: a looped queue re-adds it as a plain song.
      clearPlacement(track);
      metadata.endedEarly = undefined;
      this.reportedFailures.delete(queue);
      // A song coming back after a restart was counted when it first started: a "resume", not another play.
      const resumed = isResumedStart(queue, track);
      this.recordTrack(queue, track, resumed ? "resume" : "start");
      // What the session played, for the ended card (feedback ask, save as server playlist).
      if (queue.guild?.id) noteSessionStart(queue.guild.id, track);
      if (!resumed) {
        if (queue.guild?.id) void GuildSettingsService.getInstance().incrementSongPlayed(queue.guild.id);
        linkedStats.songsPlayed++;
      } else if (metadata.resumed?.paused) {
        // Only now is there audio to pause: the player ignores a pause while the stream is still buffering.
        queue.node.setPaused(true);
      }
      // Everyone had left and the player was paused for it; a skip from the
      // dashboard still moved on. This song waits too, until someone is back.
      if (isPausedForEmptyChannel(queue)) {
        queue.node.setPaused(true);
      }
      // Growth: a server's first song marks it activated (GA, referral reward); the session log's song count feeds the tips.
      if (queue.guild) {
        void onFirstPlay(queue.guild);
        void maybeTip(queue);
      }

      console.log(`[DiscordPlayer] ▶️ Now playing: ${track.title} (${track.source}, ${track.duration})`);
      debug("url:", track.url);
      void this.prepareNext(queue);
      // The player panel (services/playerPanel.ts) announces the song.
    });

    // Player finish - track finished playing
    this.player.events.on("playerFinish", (queue: GuildQueue, track: Track) => {
      if (isGuessGameQueue(queue)) return;
      const metadata = queue.metadata as QueueMetadata | null | undefined;
      if (metadata?.endedEarly === track) {
        // Its skip or failure was recorded, with the part that played: this is not a second ending.
        metadata.endedEarly = undefined;
        return;
      }
      console.log(`[DiscordPlayer] ✅ Finished: ${track.title} (${queue.tracks.size} left)`);
      // The part before a restart was counted when the restart stopped it.
      const resumedFromMs = isResumedStart(queue, track) ? (metadata?.resumed?.fromMs ?? 0) : 0;
      const played = Math.max(0, track.durationMS - resumedFromMs);
      // What really played: a stream that died early also reports a finish.
      const open = metadata?.openTrack?.track === track ? metadata.openTrack : undefined;
      const listenedMs = open ? Math.min(played, playedSoFar(open)) : undefined;
      const cutMs = cutSoFar(open);
      this.closeTrack(queue);
      if (listenedMs !== undefined && endedInSilence(listenedMs, played)) {
        console.error(`[DiscordPlayer] 🔇 Ended after ${listenedMs} ms without sound: ${track.title} (${track.source})`);
        this.recordTrack(queue, track, "error", { error: new Error(`no sound: ended after ${listenedMs} ms`), playedMs: listenedMs, cutMs });
        this.noteSilentSong(queue, track);
        return;
      }
      // A "finish" stands for the whole song unless it says how much played.
      this.recordTrack(queue, track, "finish", { ...(resumedFromMs ? { playedMs: played } : {}), listenedMs, cutMs });
      if (queue.guild?.id && played > 0) {
        void GuildSettingsService.getInstance().addPlaytime(queue.guild.id, Math.round(played / 1000));
      }
      debug("next:", queue.tracks.at(0)?.title || "none", "deleted:", queue.deleted);
    });

    // Paused time is not listening time (QueueMetadata.openTrack).
    this.player.events.on("playerPause", (queue: GuildQueue) => {
      const open = (queue.metadata as QueueMetadata | null | undefined)?.openTrack;
      if (open) open.pausedAt ??= Date.now();
    });
    this.player.events.on("playerResume", (queue: GuildQueue) => {
      const open = (queue.metadata as QueueMetadata | null | undefined)?.openTrack;
      if (!open?.pausedAt) return;
      open.pausedMs = (open.pausedMs ?? 0) + Date.now() - open.pausedAt;
      open.pausedAt = undefined;
    });
    // Somebody moved the bot: the song goes on in the other channel.
    this.player.events.on("voiceStateUpdate", (queue: GuildQueue, _old, now) => {
      const open = (queue.metadata as QueueMetadata | null | undefined)?.openTrack;
      if (open && now.channel && now.id === now.guild.client.user?.id) open.channel = now.channel;
    });

    // Player skip - track was skipped
    this.player.events.on("playerSkip", (queue: GuildQueue, track: Track, reason: TrackSkipReason, description: string) => {
      // NoStream (ERR_NO_STREAM): the stream extraction failed.
      const failedToLoad = reason === TrackSkipReason.NoStream;
      // Skip pressed again before the song was over: it is already recorded as ended early.
      const recorded = (queue.metadata as QueueMetadata | null | undefined)?.endedEarly === track;
      // The guess game handles its own failed previews.
      if (!isGuessGameQueue(queue) && !recorded) {
        console.log(`[DiscordPlayer] ⏭️ Skipped: ${track.title} (${reason})`);
        this.recordCutShort(queue, track, "skip", { reason: String(reason) });
        debug("description:", description, "queue size:", queue.tracks.size, "playing:", queue.node.isPlaying(), "idle:", queue.node.isIdle());
        if (failedToLoad) {
          console.error(`[DiscordPlayer] ❌ Stream extraction failed for: ${track.title}`);
          console.error(`[DiscordPlayer] ❌ Reason: ${description}`);
          void this.notifyTrackFailed(queue, track);
        }
      }
      // The player moves on by itself from a song that failed to load. A
      // repeated skip gets here too: the first one may not have ended the song
      // (playing then, paused since). Kept last: it reports the song finished
      // from inside this call.
      if (!failedToLoad) endDroppedSong(queue, track);
    });

    // Audio track add
    this.player.events.on("audioTrackAdd", (queue: GuildQueue, track: Track) => {
      if (isGuessGameQueue(queue)) return;
      console.log(`[DiscordPlayer] ➕ Added to queue: ${track.title} (#${queue.tracks.size})`);
      // Autoplay's pick, or a song put first, arrives while the current one plays.
      if (this.remote.inSpell) void this.prepareNext(queue);
    });
    this.player.events.on("audioTracksAdd", (queue: GuildQueue) => {
      if (!isGuessGameQueue(queue) && this.remote.inSpell) void this.prepareNext(queue);
    });

    // Queue ended
    this.player.events.on("emptyQueue", (queue: GuildQueue) => {
      console.log("[DiscordPlayer] 🏁 Queue ended");
    });

    // Empty channel (everyone left)
    this.player.events.on("emptyChannel", (queue: GuildQueue) => {
      console.log("[DiscordPlayer] 👥 Voice channel is empty");
    });

    // Error handling
    this.player.events.on("error", (queue: GuildQueue, error: Error) => {
      abandonDeadReplay(queue);
      // The player repeats a failed stream, already reported as a player error, as queue errors.
      if (this.reportedFailures.get(queue) === error.message) return;
      if (!isRefusalOfEndedSong(queue, error)) {
        console.error("[DiscordPlayer] ❌ Queue error:", error);
        console.error("[DiscordPlayer] ❌ Error stack:", error.stack);
        TelemetryService.getInstance().noteError("player", error);
        TelemetryService.getInstance().record(errorEvent({ scope: "player", error, guildId: queue.guild?.id }));
      }
      if (isVoiceNeverReady(queue) && !isGuessGameQueue(queue)) {
        // Ending the session lets go of the dead connection, so the next /play
        // joins the channel again from scratch. Later, not from inside this
        // error: the player may still emit its own error on the dispatcher,
        // and a deleted queue no longer listens to it.
        setImmediate(() => {
          if (queue.deleted || !isVoiceNeverReady(queue)) return;
          console.error(`[DiscordPlayer] 🔇 Voice never got ready in ${queue.guild?.id}: ending the session so the next play joins again`);
          try {
            queue.delete();
          } catch (e) {
            console.error("[DiscordPlayer] ❌ Could not end the session:", e);
          }
        });
        return;
      }
      moveOnFromDeadSong(queue);
    });

    this.player.events.on("playerError", async (queue: GuildQueue, error: Error, track: Track) => {
      const guessGame = isGuessGameQueue(queue);
      console.error(`[DiscordPlayer] ❌ Player error on track: ${guessGame ? "(guess game preview)" : track?.title || 'unknown'}`);
      console.error("[DiscordPlayer] ❌ Error:", error.message);
      console.error("[DiscordPlayer] ❌ Stack:", error.stack);
      this.reportedFailures.set(queue, error.message);
      if (guessGame) {
        TelemetryService.getInstance().noteError("player", error);
        return;
      }
      // A song the player could not get a stream for is reported as a skip first, with its own note.
      const announced = Boolean(track) && (queue.metadata as QueueMetadata | null | undefined)?.endedEarly === track;
      this.recordCutShort(queue, track, "error", { error });
      TelemetryService.getInstance().noteError("player", error);
      TelemetryService.getInstance().record(
        errorEvent({ scope: "player", error, guildId: queue.guild?.id, track: track?.title })
      );
      if (track && !announced) void this.notifyTrackFailed(queue, track);
    });

    // Connection events
    this.player.events.on("connection", (queue: GuildQueue) => {
      console.log("[DiscordPlayer] 🔊 Connected to voice channel");
      if (queue.guild) watchVoiceConnection(queue.guild.id, queue.connection);
      if (queue.guild && queue.connection) this.guardFirstConnect(queue);
    });

    this.player.events.on("disconnect", (queue: GuildQueue) => {
      console.log("[DiscordPlayer] 🔇 Disconnected from voice channel");
      const restarting = (queue.metadata as QueueMetadata | null | undefined)?.restarting;
      this.recordStopped(queue, "disconnect");
      if (queue.guild) endSession(queue.guild.id);
      if (queue.guild && !restarting) this.recordVoiceLost(queue);
    });

    // Queue deleted event
    this.player.events.on("queueDelete", (queue: GuildQueue) => {
      console.log(`[DiscordPlayer] 🗑️ Queue deleted for guild: ${queue.guild?.id}`);
      this.recordStopped(queue, stopReason(queue));
      if (queue.guild) endSession(queue.guild.id);
    });

    // Debug event - very noisy, enable only with PLAYER_DEBUG=1
    if (process.env.PLAYER_DEBUG) {
      this.player.events.on("debug", (queue: GuildQueue, message: string) => {
        console.log(`[DiscordPlayer] 🐛 Debug: ${message}`);
      });
    }

    // Player trigger - fires when player is about to play a track
    // Fires whenever a new audio resource starts playing (each track, filter
    // change and seek), each with a fresh Opus encoder: configure it.
    this.player.events.on("playerTrigger", (queue: GuildQueue, track: Track, reason: string) => {
      debug(`trigger: ${track.title} (${reason}, ${queue.tracks.size} remaining)`);
      // The replay of a seek or an effect took over, maybe from the song that came after a skip.
      const open = (queue.metadata as QueueMetadata | null | undefined)?.openTrack;
      if (open && reason === "filters") open.resource = undefined;
      this.applyAudio(queue);
    });
  }

  /**
   * Put the queue's audio tier into its live Opus encoder and remember what
   * the encoder now sends. Safe to call at any time.
   */
  public applyAudio(queue: GuildQueue): number | null {
    const metadata = (queue.metadata || {}) as QueueMetadata;
    const kbps = applyAudioProfile(queue, metadata.audioBitrate ?? 128);
    if (kbps) {
      if (kbps !== metadata.encodedKbps) console.log(`[DiscordPlayer] 🎚️ Opus ${kbps} kbps in ${queue.guild?.id} (tier ${metadata.audioBitrate ?? 128})`);
      metadata.encodedKbps = kbps;
      queue.metadata = metadata;
    }
    return kbps;
  }

  /** Someone with a higher audio tier joined the session: upgrade it now. */
  private raiseAudioTier(queue: GuildQueue, audioBitrate: number): void {
    const metadata = (queue.metadata || {}) as QueueMetadata;
    if (audioBitrate <= (metadata.audioBitrate ?? 0)) return;
    metadata.audioBitrate = audioBitrate;
    queue.metadata = metadata;
    this.applyAudio(queue);
  }

  /**
   * Tell the channel a song could not be played (and was skipped). The note
   * removes itself after 30 s so it doesn't bury the player panel.
   */
  private async notifyTrackFailed(queue: GuildQueue, track: Track): Promise<void> {
    const channel = ((queue.metadata || {}) as QueueMetadata).channel;
    if (!channel || !("send" in channel)) return;
    try {
      const title = track.title.replace(/[*_`~|]/g, "").slice(0, 80);
      const locale = await localeForGuild(queue.guild);
      const message = await channel.send({
        content: `⚠️ ${runWithLocale(locale, () => i18n.__mf("player.trackFailed", { title }))}`,
        components: [runWithLocale(locale, () => new ActionRowBuilder<ButtonBuilder>().addComponents(reportButton("failed")))],
        allowedMentions: { parse: [] },
      });
      setTimeout(() => void message.delete().catch(() => undefined), 30_000).unref();
    } catch {
      /* no permission to post: nothing else to do */
    }
  }

  /** Tell the channel a song gave no sound, at most once per SILENT_NOTICE_EVERY_MS. */
  private noteSilentSong(queue: GuildQueue, track: Track): void {
    const now = Date.now();
    if (now - (this.silentNotices.get(queue) ?? 0) < SILENT_NOTICE_EVERY_MS) return;
    this.silentNotices.set(queue, now);
    void this.notifyTrackFailed(queue, track);
  }

  /** The open song ended on its own terms (finish, failure): nothing to stop. */
  private closeTrack(queue: GuildQueue): void {
    const metadata = queue.metadata as QueueMetadata | null | undefined;
    if (!metadata) return;
    metadata.openTrack = undefined;
    metadata.resumed = undefined;
  }

  /** How long the song still playing has played, pauses out (undefined: none is). For the session log. */
  public openTrackPlayedMs(queue: GuildQueue): number | undefined {
    const open = (queue.metadata as QueueMetadata | null | undefined)?.openTrack;
    return open ? playedSoFar(open) : undefined;
  }

  /**
   * The queue went away mid-song: record a "stop" with how long it played and
   * count that time, which playerFinish never will. Once per song. A session
   * saved for after a restart reports "restart" whatever tore the queue down.
   */
  private recordStopped(queue: GuildQueue, reason: ReturnType<typeof stopReason> | "removed"): void {
    const metadata = queue.metadata as QueueMetadata | null | undefined;
    const open = metadata?.openTrack;
    if (!metadata || !open) return;
    metadata.openTrack = undefined;
    const played = playedSoFar(open);
    this.recordTrack(queue, open.track, "stop", {
      reason: metadata.restarting ? "restart" : reason,
      playedMs: played,
      cutMs: cutSoFar(open),
      heardBy: open.channel ? listenersIn(open.channel) : undefined
    });
    this.creditPlayed(queue, played);
  }

  /**
   * A new voice connection that hangs is helped within seconds instead of
   * letting the song wait out the 120 s connectionTimeout
   * (services/voiceReady); each one is recorded as a `voice_slow` event.
   */
  private guardFirstConnect(queue: GuildQueue): void {
    const guild = queue.guild;
    guardVoiceReady(queue.connection as unknown as Parameters<typeof guardVoiceReady>[0], (slow) => {
      console.log(`[DiscordPlayer] 🐢 Slow voice connection in ${guild.id}: stuck ${slow.stuck}, ${slow.resends} resent, ${slow.rejoins} fresh join(s), ready ${slow.readyMs === null ? "never" : `after ${slow.readyMs} ms`}`);
      TelemetryService.getInstance().record(
        guildEvent({ guildId: guild.id, event: "voice_slow", name: guild.name, memberCount: guild.memberCount, slow })
      );
    });
  }

  /**
   * The bot lost its voice channel without a command: record why (a member
   * disconnected it, the channel went, the connection broke, the bot was
   * removed) as a `voice_lost` event, once the server has had a moment to
   * report a removal (services/voiceLoss).
   */
  private recordVoiceLost(queue: GuildQueue): void {
    const guild = queue.guild;
    const channelId = queue.channel?.id;
    judgeVoiceLoss(
      guild.id,
      {
        inGuild: () => guild.client.guilds.cache.has(guild.id),
        channelExists: () => !channelId || guild.channels.cache.has(channelId)
      },
      (reason) =>
        TelemetryService.getInstance().record(
          guildEvent({ guildId: guild.id, event: "voice_lost", name: guild.name, memberCount: guild.memberCount, reason })
        )
    );
  }

  /**
   * The bot is no longer in a server (kicked, banned, the server deleted).
   * discord.js tears the voice connection down without the voice state
   * update the player goes by, so the player hears of nothing: the song
   * would stay "playing" with no end record and the queue would stay
   * cached. The session ends here, the song recorded as stopped.
   */
  public onRemovedFromGuild(guildId: string): void {
    const queue = this.getQueue(guildId);
    if (!queue) return;
    this.recordStopped(queue, "removed");
    queue.delete();
  }

  /**
   * Stop the music and empty the queue, but keep the session: the bot stays
   * in the voice channel (24/7, a game handing a borrowed queue back). The
   * song that was playing is recorded as stopped, with the time it played,
   * and not as finished when the player reports it so. A loop is turned off,
   * as it is where stopping makes the bot leave: the player would start a
   * looped song again the moment it ended.
   */
  public stopMusic(queue: GuildQueue): void {
    const metadata = queue.metadata as QueueMetadata | null | undefined;
    const current = queue.currentTrack;
    this.recordStopped(queue, "stopped");
    if (metadata && current) metadata.endedEarly = current;
    queue.setRepeatMode(QueueRepeatMode.OFF);
    // Told first: the player reports the emptied queue as "ran out" (emptyQueue), not as stopped.
    for (const listener of this.musicStopListeners) {
      try {
        listener(queue);
      } catch (error) {
        console.error("[DiscordPlayer] Stop listener failed:", error);
      }
    }
    queue.node.stop();
    endDroppedSong(queue, current);
  }

  /** How the audio of each song was last got (openYtDlpStream), for its "start" event. */
  private readonly fetched = new WeakMap<Track, SongFetch>();
  private readonly musicStopListeners = new Set<(queue: GuildQueue) => void>();

  /**
   * Hear of every `stopMusic` (Stop on a 24/7 server, a game taking the
   * player) before the queue is emptied: the player then reports the queue
   * as having run out, which is not the same thing to anything that would
   * carry on playing after the last song.
   */
  public onMusicStop(listener: (queue: GuildQueue) => void): void {
    this.musicStopListeners.add(listener);
  }

  /**
   * `track` ended before its time: it was skipped, or its stream failed. The
   * "finished" the player reports for it next is ignored
   * (QueueMetadata.endedEarly). When it is the song that was playing, the
   * event carries how long it played and that time is counted. A song that
   * never started (still loading, or it failed to load) played nothing.
   */
  private recordCutShort(
    queue: GuildQueue,
    track: Track | undefined,
    event: "skip" | "error",
    cause: { reason?: string; error?: unknown }
  ): void {
    const metadata = queue.metadata as QueueMetadata | null | undefined;
    const open = track && metadata?.openTrack?.track === track ? metadata.openTrack : undefined;
    const played = open ? playedSoFar(open) : undefined;
    const cutMs = cutSoFar(open);
    this.closeTrack(queue);
    this.recordTrack(queue, track, event, { ...cause, playedMs: played, cutMs });
    if (metadata) metadata.endedEarly = track;
    if (played !== undefined) this.creditPlayed(queue, played);
  }

  /** Add the part of a song that played before it was cut short to the server's listening time. */
  private creditPlayed(queue: GuildQueue, played: number): void {
    if (queue.guild?.id && played >= 1000) {
      void GuildSettingsService.getInstance().addPlaytime(queue.guild.id, Math.round(played / 1000));
    }
  }

  /**
   * Hear of every song's start and end exactly as telemetry records them:
   * "start" / "resume" when it starts, then one of "finish", "skip", "stop"
   * or "error" with the time it played. Guess-the-song previews are never
   * reported. A listener must not throw; one that does is logged and skipped.
   * Returns a function that stops listening.
   */
  public onTrackEvent(listener: TrackLifecycleListener): () => void {
    this.trackListeners.add(listener);
    return () => this.trackListeners.delete(listener);
  }

  /** Shape a track lifecycle event for telemetry (never throws). */
  private recordTrack(
    queue: GuildQueue,
    track: Track | undefined,
    event: TrackEventType,
    extra?: { reason?: string; error?: unknown; playedMs?: number; listenedMs?: number; cutMs?: number; heardBy?: number }
  ): void {
    const guildId = queue.guild?.id;
    if (!guildId || !track) return;
    // Every end of a song passes here: the session log keeps its longest listen,
    // as measured (a finish says it by `listenedMs`). A song that never
    // started reports no time: it leaves the playing one alone.
    const listened = event === "start" || event === "resume" ? undefined : event === "finish" ? extra?.listenedMs : extra?.playedMs;
    if (listened !== undefined) noteSessionListen(guildId, listened);
    TelemetryService.getInstance().record(
      trackEvent({
        guildId,
        event,
        title: track.title,
        author: track.author,
        url: track.url,
        source: track.source,
        trackDurationMs: track.durationMS,
        requestedById: track.requestedBy?.id,
        reason: extra?.reason,
        error: extra?.error,
        playedMs: extra?.playedMs,
        cutMs: extra?.cutMs,
        fetched: event === "start" ? this.fetched.get(track) : undefined,
        heardBy: extra?.heardBy
      })
    );
    for (const listener of this.trackListeners) {
      try {
        listener(queue, track, event, { playedMs: extra?.playedMs, reason: extra?.reason, listenedMs: extra?.listenedMs });
      } catch (error) {
        console.error("[DiscordPlayer] Track listener failed:", error);
      }
    }
  }

  /**
   * Get emoji based on track source
   */
  private getPlatformEmoji(source: string): string {
    switch (source.toLowerCase()) {
      case "youtube":
        return "▶️";
      case "soundcloud":
        return "";
      case "spotify":
        return "";
      default:
        return "";
    }
  }

  /**
   * Get the player instance
   */
  public getPlayer(): Player | null {
    return this.player;
  }

  /**
   * Check if initialized
   */
  public isInitialized(): boolean {
    return this.initialized;
  }

  /**
   * Look tracks up without playing them (/playlists add, /collections import,
   * the web player's link search). Like /play, a YouTube video link the
   * extractor cannot describe (bot check on the server's IP) is built from
   * its search listing, so saving or listing it works while YouTube refuses
   * this server its watch info.
   */
  public async search(
    query: string,
    options: { requestedBy?: User | null; searchEngine?: SearchQueryType } = {}
  ): Promise<SearchResult | null> {
    if (!this.player) {
      console.error("[DiscordPlayer] Player not initialized");
      return null;
    }

    const normalized = await plainLink(query);
    const requestedBy = options.requestedBy ?? null;
    // A link one of our own extractors plays goes to it whatever the caller asked for.
    const searchEngine = (sourceSearchEngine(normalized) as SearchQueryType | null) ?? options.searchEngine;
    let result: SearchResult | null = null;
    try {
      result = await this.player.search(normalized, {
        requestedBy: requestedBy ?? undefined,
        ...(searchEngine ? { searchEngine } : {}),
        fallbackSearchEngine: unknownQueryType(normalized),
      });
    } catch (error) {
      console.error("[DiscordPlayer] Search error:", error);
    }
    if ((!result || result.isEmpty()) && isHttpUrl(normalized)) {
      result = (await this.trackForVideoLink(normalized, requestedBy).catch(() => null))?.result ?? result;
    }
    return result;
  }

  /**
   * Is this a page of YouTube songs yt-dlp lists (post-normalisation): a
   * playlist, a channel, a YouTube Music album?
   */
  private static isYouTubeListing(query: string): boolean {
    if (youTubePageOf(query)) return true;
    try {
      const url = new URL(query);
      return url.host === "www.youtube.com" && url.pathname === "/playlist" && url.searchParams.has("list");
    } catch {
      return false;
    }
  }

  /** Seconds to mm:ss / h:mm:ss, the format discord-player displays. */
  private static formatDuration(seconds: number | null): string {
    if (!seconds || seconds < 0) return "0:00";
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const pad = (n: number) => String(n).padStart(2, "0");
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
  }

  /**
   * Expand a YouTube / YouTube Music playlist into its entries with yt-dlp.
   *
   * discord-player-youtubei@2 pins youtubei.js ^16, whose parser no longer
   * understands YouTube playlist pages - it returns the playlist title with
   * zero tracks, which reaches the user as "No results found". yt-dlp already
   * streams every track we play and now self-updates on boot, so it is the
   * more durable source for the track list too. The Mixes it cannot list come
   * from YouTube Music (services/youtubeMix).
   */
  public async listYouTubePlaylist(
    url: string,
    limit: number
  ): Promise<{ title: string; entries: PlaylistEntry[] } | null> {
    const page = youTubePageOf(url);
    if (page) return this.listYouTubePage(page, limit);
    const listed = await this.listWithYtDlp(url, limit);
    if (listed?.entries.length) return listed;
    const entries = await listMix(url, limit);
    if (entries.length === 0) return listed;
    console.log(`[DiscordPlayer] ↪️ yt-dlp could not list this Mix, YouTube Music gave ${entries.length} songs: ${url}`);
    return { title: `YouTube Mix: ${entries[0].title}`, entries };
  }

  /**
   * The newest uploads of a channel, or the songs of a YouTube Music album
   * page. An artist's "Topic" channel lists no videos: their songs come from
   * YouTube Music.
   */
  private async listYouTubePage(page: YouTubePage, limit: number): Promise<{ title: string; entries: PlaylistEntry[] } | null> {
    const wanted = page.channel ? Math.min(limit, CHANNEL_SONGS) : limit;
    let listed: { title: string; entries: PlaylistEntry[] } | null = null;
    for (const url of page.urls) {
      listed = await this.listWithYtDlp(url, wanted);
      // A channel's own page gives that many of each of its tabs.
      if (listed?.entries.length) return { ...listed, entries: listed.entries.slice(0, wanted) };
    }
    const artist = listed && topicArtist(listed.title);
    if (!artist) return listed;
    const songs = await songsByArtist(artist);
    return { title: artist, entries: songs.map((song) => ({ id: song.id, title: song.title, duration: song.durationSec, uploader: song.artists.join(", ") })) };
  }

  /** A channel's "/live" link → the video it is streaming now, or the channel itself when it is not live. Other text unchanged. */
  private async followLiveLink(query: string): Promise<string> {
    const page = youTubePageOf(query);
    if (!page?.live || !page.channel) return query;
    const streams = await this.listWithYtDlp(`${page.channel}/streams`, LIVE_LOOKUP);
    const live = streams?.entries.find((entry) => entry.live);
    return live ? `https://www.youtube.com/watch?v=${live.id}` : page.channel;
  }

  private async listWithYtDlp(url: string, limit: number): Promise<{ title: string; entries: PlaylistEntry[] } | null> {
    try {
      // Listing pages 100 entries at a time; a 1,000-song list on a busy box can take minutes,
      // and it never had a limit before yt-dlp metadata got its 45 s default.
      const json = await ytdlpJson(url, { flat: true, limit, timeoutMs: 45_000 + limit * 150 });
      return { title: json?.title || "YouTube Playlist", entries: listingEntries(json) };
    } catch (error) {
      console.error(`[DiscordPlayer] ❌ Playlist expansion failed: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * A Track for a yt-dlp listing entry that streams through the same yt-dlp
   * createStream hook as searched tracks.
   */
  public buildYouTubeTrack(entry: PlaylistEntry, requestedBy: User | null, extractor: Track["extractor"]): Track {
    const track = new Track(this.player!, {
      title: entry.title,
      description: "",
      author: entry.uploader || "Unknown",
      url: `https://www.youtube.com/watch?v=${entry.id}`,
      thumbnail: `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg`,
      duration: DiscordPlayerService.formatDuration(entry.duration),
      views: 0,
      requestedBy: requestedBy ?? undefined,
      source: "youtube",
      queryType: QueryType.YOUTUBE_VIDEO,
      raw: entry,
    });
    track.extractor = extractor;
    return track;
  }

  /**
   * A one-track result for a YouTube video link whose lookup came back empty,
   * from the search listing / oEmbed (findYouTubeVideo), else from yt-dlp's
   * signed-in lookup, which also says why YouTube keeps a video from us
   * (`refused`: private, removed…). Null = not a video link.
   */
  private async trackForVideoLink(link: string, requestedBy: User | null): Promise<{ result: SearchResult | null; refused?: YouTubeRefusal | null } | null> {
    const id = youTubeVideoId(link);
    if (!id || !this.player) return null;
    let video = await findYouTubeVideo(id);
    if (video) {
      console.warn(`[DiscordPlayer] ↪️ YouTube would not describe ${id} to this server; using its listing: ${video.title}`);
    } else {
      const answer = await askYtDlpForVideo(id, this.youTubeAccess);
      if (!answer.video) return { result: null, refused: answer.refused };
      video = answer.video;
      console.log(`[DiscordPlayer] ↪️ No public listing names ${id}, yt-dlp does: ${video.title}`);
    }
    const track = this.buildYouTubeTrack(
      { id, title: video.title, duration: video.durationSec, uploader: video.author },
      requestedBy,
      this.getYouTubeExtractor()
    );
    return { result: this.searchResultOf(link, track, requestedBy) };
  }

  /** A one-track search result for a YouTube track we built ourselves. */
  private searchResultOf(query: string, track: Track, requestedBy: User | null): SearchResult {
    return new SearchResult(this.player!, {
      query,
      queryType: QueryType.YOUTUBE_VIDEO,
      tracks: [track],
      extractor: track.extractor,
      requestedBy: requestedBy ?? undefined,
    } as any);
  }

  /** The registered YouTube extractor (used for tracks we build ourselves). */
  public getYouTubeExtractor(): Track["extractor"] {
    return (this.player?.extractors.get(YoutubeiExtractor.identifier) as Track["extractor"]) ?? null;
  }

  /**
   * Queue a yt-dlp listing as tracks that stream via the same yt-dlp hook.
   * `place` puts them into a running queue when they have a place there
   * (play next, priority); otherwise the first starts through the normal path
   * and the rest are appended.
   */
  private async playExpandedPlaylist(
    voiceChannel: NonNullable<GuildMember["voice"]["channel"]>,
    playlistUrl: string,
    expanded: { title: string; entries: PlaylistEntry[] },
    playOptions: Parameters<Player["play"]>[2],
    requestedBy: User | null,
    audioBitrate: number,
    startTime: number,
    place: (tracks: Track[]) => Placed
  ): Promise<{ track: Track; queue: GuildQueue; searchResult: SearchResult; playlist: Playlist | null; position: number }> {
    const player = this.player!;
    const [first] = expanded.entries;

    // The first song is built from its listing entry like the rest: looking
    // it up again would fail whenever YouTube bot-checks the server's IP.
    const extractor = this.getYouTubeExtractor();
    const allTracks = expanded.entries.map((entry) => this.buildYouTubeTrack(entry, requestedBy, extractor));

    const placed = place(allTracks);
    let queue: GuildQueue;
    let searchResult: SearchResult;
    if (placed.queue) {
      queue = placed.queue;
      searchResult = this.searchResultOf(playlistUrl, allTracks[0], requestedBy);
    } else {
      const result = await player.play(voiceChannel, allTracks[0], playOptions);
      if (allTracks.length > 1) result.queue.addTrack(allTracks.slice(1));
      queue = result.queue;
      searchResult = result.searchResult;
    }

    const playlist = new Playlist(player, {
      title: expanded.title,
      description: "",
      thumbnail: allTracks[0].thumbnail,
      type: "playlist",
      source: "youtube",
      author: { name: first.uploader || "YouTube", url: "" },
      tracks: allTracks,
      id: new URL(playlistUrl).searchParams.get("list") || "",
      url: playlistUrl,
      rawPlaylist: expanded,
    });

    for (const track of allTracks) track.playlist = playlist;
    searchResult.setTracks(allTracks).setPlaylist(playlist);

    console.log(
      `[DiscordPlayer] ⚡ Loaded playlist in ${Date.now() - startTime}ms via yt-dlp: ${playlist.title} (${allTracks.length} tracks) @ ${audioBitrate}kbps`
    );

    return { track: allTracks[0], queue, searchResult, playlist, position: placed.position };
  }

  /**
   * Queue options derived from the server's settings: default volume, the
   * leave timers and 24/7. Only applied when a new queue is created.
   */
  private async buildNodeOptions(settings: IGuildSettings | null, metadata: QueueMetadata) {
    const stay247 = Boolean(stay247Of(settings)?.enabled);
    const leaveCooldownMs = Math.max(30, settings?.autoLeaveTimeout ?? 300) * 1000;
    metadata.stay247 = stay247;
    metadata.autoplay = metadata.autoplay ?? Boolean(settings?.autoplay);

    return {
      metadata,
      leaveOnEmpty: !stay247 && (settings?.autoLeaveEmpty ?? true),
      leaveOnEmptyCooldown: leaveCooldownMs,
      leaveOnEnd: !stay247,
      leaveOnEndCooldown: leaveCooldownMs,
      leaveOnStop: !stay247,
      pauseOnEmpty: true,
      selfDeaf: true,
      volume: Math.min(settings?.maxVolume ?? 100, settings?.defaultVolume ?? 80),
      bufferingTimeout: 3_000, // 3s — start with headroom in the buffer, not on the first bytes
      connectionTimeout: 120_000, // 120s — default; voice DAVE handshake needs time
    };
  }

  /**
   * Put the server's leave timers / 24/7 back on a live queue (after a guess
   * game borrowed it). Never throws.
   */
  public async applyServerOptions(queue: GuildQueue): Promise<void> {
    const metadata = (queue.metadata || {}) as QueueMetadata;
    const settings = await this.settingsFor(queue.guild.id);
    const derived = await this.buildNodeOptions(settings, metadata);
    queue.metadata = metadata;
    const options = queue.options as any;
    options.leaveOnEmpty = derived.leaveOnEmpty;
    options.leaveOnEmptyCooldown = derived.leaveOnEmptyCooldown;
    options.leaveOnEnd = derived.leaveOnEnd;
    options.leaveOnEndCooldown = derived.leaveOnEndCooldown;
    options.leaveOnStop = derived.leaveOnStop;
    options.pauseOnEmpty = derived.pauseOnEmpty;
  }

  /**
   * Create (or reuse) the guild queue with the server's settings applied,
   * without playing anything (/join, 24/7, a session resumed after a restart).
   * `volume` replaces the server's default on a new queue, within its maximum.
   */
  public async createQueue(guild: import("discord.js").Guild, textChannel: TextChannel | null, volume?: number) {
    if (!this.player) throw new Error("Player not initialized");
    const existing = this.player.nodes.get(guild.id);
    if (existing && !existing.deleted) return existing;
    const settings = await this.settingsFor(guild.id);
    const metadata: QueueMetadata = { channel: textChannel ?? undefined, audioBitrate: 128 };
    const options = await this.buildNodeOptions(settings, metadata);
    if (volume !== undefined) options.volume = Math.max(0, Math.min(settings?.maxVolume ?? 100, volume));
    return this.player.nodes.create(guild, options);
  }

  /**
   * A song from Spotify / Apple Music / Deezer, matched on YouTube when its
   * turn comes (matchTrack). Shows the service's title, artist and cover;
   * `cover` is the album/playlist art for songs without their own.
   */
  private buildBridgedTrack(song: BridgedSong, requestedBy: User | null, cover: string | null = null): Track {
    const track = new Track(this.player!, {
      title: song.title,
      description: "",
      author: song.artist || "Unknown",
      url: ytSearchUrl(song),
      thumbnail: song.thumbnail ?? cover ?? "",
      duration: DiscordPlayerService.formatDuration(song.durationSec),
      views: 0,
      requestedBy: requestedBy ?? undefined,
      source: "youtube",
      queryType: QueryType.YOUTUBE_SEARCH,
      raw: song,
    });
    track.extractor = this.getYouTubeExtractor();
    return track;
  }

  /** Tracks queued as "ytsearch1:Artist - Title" (bridged links, saved playlists, imports). */
  public static needsMatch(track: Track): boolean {
    return /^ytsearch\d*:/i.test(track.url || "");
  }

  /** What we know about a lazily matched track: the service's own data when we have it. */
  private static songQueryOf(track: Track): SongQuery {
    const raw = (track.raw ?? {}) as Partial<BridgedSong> & { author?: string };
    const artist = [raw.artist, raw.author, track.author].find((a) => a && a !== "Unknown" && a !== "Unknown Artist") ?? "";
    return {
      title: raw.title || track.title,
      artist,
      durationSec: raw.durationSec ?? (track.durationMS ? Math.round(track.durationMS / 1000) : null),
    };
  }

  /**
   * The URL to stream for a lazily matched track: the YouTube Music (or
   * duration-checked YouTube) match, else its "ytsearch1:" query for yt-dlp.
   * A match also fills in the cover when the song had none of its own.
   */
  public async matchTrack(track: Track): Promise<string> {
    if (!DiscordPlayerService.needsMatch(track)) return track.url;
    const song = DiscordPlayerService.songQueryOf(track);
    const started = Date.now();
    const match = await resolveSong(song).catch(() => null);
    if (!match) {
      console.log(`[SongMatch] ❔ No checked match for "${song.artist} - ${song.title}", using yt-dlp's first result`);
      return track.url;
    }
    const raw = (track.raw ?? {}) as Partial<BridgedSong>;
    if (match.thumbnail && (!raw.thumbnail || !track.thumbnail)) track.thumbnail = match.thumbnail;
    const fallback = track.url;
    track.url = match.url;
    track.raw = { ...(track.raw ?? {}), matchedFrom: fallback, matchVia: match.via };
    console.log(
      `[SongMatch] 🎯 "${song.artist} - ${song.title}" → ${match.id} via ${match.via} (${match.durationSec ?? "?"}s vs ${song.durationSec ?? "?"}s) in ${Date.now() - started}ms`
    );
    return match.url;
  }

  /**
   * Get the next song ready while this one plays, so its turn starts without
   * the search, nor the slow download when YouTube refuses this server.
   */
  private async prepareNext(queue: GuildQueue): Promise<void> {
    const next = queue.tracks.at(0);
    if (!next) return;
    try {
      const url = await this.matchTrack(next);
      if (remoteEnabled()) await this.remote.prepare(url);
    } catch (error) {
      console.warn(`[DiscordPlayer] Next song not prepared: ${(error as Error)?.message ?? error}`);
    }
  }

  /**
   * Another upload of `track`'s song when `failedUrl` cannot be played
   * (age-restricted, removed, or every way to fetch it failed). The track
   * keeps its title and cover; its URL becomes the upload that plays.
   */
  public async alternateFor(track: Track, failedUrl: string): Promise<string | null> {
    const { song, match } = await DiscordPlayerService.otherUploadOf(track, failedUrl);
    if (!match) {
      console.log(`[SongMatch] ❔ No other upload of "${song.artist} - ${song.title}"`);
      return null;
    }
    return DiscordPlayerService.switchUpload(track, failedUrl, match);
  }

  /**
   * The same recording in another upload, for a video YouTube refuses while
   * the data API still works on it: null unless title, artist and length all
   * agree. The track changes only once that upload's audio plays.
   */
  public async twinFor(track: Track, failedUrl: string): Promise<Twin | null> {
    const { song, match } = await DiscordPlayerService.otherUploadOf(track, failedUrl);
    if (!match || !isSameRecording(song, match)) return null;
    return { url: match.url, use: () => DiscordPlayerService.switchUpload(track, failedUrl, match) };
  }

  private static async otherUploadOf(track: Track, failedUrl: string): Promise<{ song: SongQuery; match: SongMatch | null }> {
    const raw = (track.raw ?? {}) as Partial<BridgedSong>;
    const durationSec = track.durationMS ? Math.round(track.durationMS / 1000) : null;
    // Songs from Spotify & co. carry their real artist; a YouTube upload only has its title and channel.
    const song = raw.artist ? DiscordPlayerService.songQueryOf(track) : songFromVideoTitle(track.title, track.author ?? "", durationSec);
    const exclude = new Set([failedUrl, track.url].map(videoIdOf).filter((id): id is string => Boolean(id)));
    return { song, match: await resolveAlternative(song, exclude).catch(() => null) };
  }

  private static switchUpload(track: Track, failedUrl: string, match: SongMatch): string {
    track.raw = { ...(track.raw ?? {}), replacedFrom: failedUrl, replacedVia: match.via };
    track.url = match.url;
    console.log(`[SongMatch] 🔁 "${track.author} - ${track.title}": ${failedUrl} → ${match.id} via ${match.via}`);
    return match.url;
  }

  private async playBridgedCollection(
    voiceChannel: NonNullable<GuildMember["voice"]["channel"]>,
    collection: Extract<Awaited<ReturnType<typeof bridgeLink>>, { kind: "collection" }>,
    playOptions: Parameters<Player["play"]>[2],
    requestedBy: User | null,
    maxDurationMs: number,
    limit: number,
    place: (tracks: Track[]) => Placed
  ): Promise<PlayResult> {
    const player = this.player!;
    let songs = collection.songs;
    if (maxDurationMs > 0) songs = songs.filter((s) => !s.durationSec || s.durationSec * 1000 <= maxDurationMs);
    if (songs.length === 0) throw new PlayError("tooLong", { max: maxDurationMs });
    // The lookup asked for one song more than fits: a playable one past the room means some were left out.
    const overflow = songs.length > limit ? { total: null } : undefined;
    songs = songs.slice(0, Math.max(1, limit));

    const tracks = songs.map((song) => this.buildBridgedTrack(song, requestedBy, collection.thumbnail));
    const playlist = new Playlist(player, {
      title: collection.title,
      description: "",
      thumbnail: collection.thumbnail ?? tracks[0].thumbnail,
      type: collection.type === "album" ? "album" : "playlist",
      source: "arbitrary",
      author: { name: tracks[0].author, url: "" },
      tracks,
      id: collection.url,
      url: collection.url,
      rawPlaylist: collection,
    });
    for (const t of tracks) t.playlist = playlist;
    const searchResult = new SearchResult(player, {
      query: collection.url,
      queryType: QueryType.AUTO,
      tracks,
      playlist,
      extractor: this.getYouTubeExtractor(),
      requestedBy: requestedBy ?? undefined,
    } as any);

    const placed = place(tracks);
    const base = { searchResult, playlist, added: tracks.length, overflow, position: placed.position };
    if (placed.queue) return { ...base, track: tracks[0], queue: placed.queue };
    const result = await player.play(voiceChannel, searchResult, playOptions);
    console.log(`[DiscordPlayer] ⚡ Bridged collection: ${collection.title} (${tracks.length} songs)`);
    return { ...base, track: result.track, queue: result.queue };
  }

  /** Settings for a guild, or null when the database is unavailable. */
  private async settingsFor(guildId: string): Promise<IGuildSettings | null> {
    try {
      return await GuildSettingsService.getInstance().getSettings(guildId);
    } catch {
      return null;
    }
  }

  /**
   * /play's lookup of a song or link: a Spotify / Apple Music / Deezer song
   * already matched on YouTube (`bridgedSong`), else the player's search,
   * with yt-dlp when youtubei.js cannot parse a YouTube search page, and a
   * video link built from its search listing when the extractor cannot
   * describe it. Throws PlayError("noResults") when nothing is found.
   */
  private async lookUp(query: string, bridgedSong: BridgedSong | null, searchEngine: SearchQueryType, requestedBy: User | null): Promise<SearchResult> {
    const player = this.player!;
    const unplayable = bridgedSong ? null : unplayableBridgeLink(query);
    if (unplayable) throw new PlayError("noResults", { query, reason: unplayable });
    let searchResult: SearchResult | null =
      bridgedSong
        ? new SearchResult(player, {
            query,
            queryType: QueryType.AUTO,
            tracks: [this.buildBridgedTrack(bridgedSong, requestedBy)],
            extractor: this.getYouTubeExtractor(),
            requestedBy: requestedBy ?? undefined,
          } as any)
        : await player.search(query, {
            requestedBy: requestedBy ?? undefined,
            // Local files go to AttachmentExtractor; non-URL queries are YouTube searches
            searchEngine,
            fallbackSearchEngine: unknownQueryType(query),
          });

    // youtubei.js sometimes cannot parse the search page YouTube serves (the
    // layout varies by request: "Type mismatch, got DecoratedAvatarView"),
    // and the search comes back empty. yt-dlp parses it independently.
    if ((!searchResult || searchResult.isEmpty()) && searchEngine === QueryType.YOUTUBE_SEARCH) {
      const found = await this.listYouTubePlaylist(`ytsearch1:${query}`, 1);
      const entry = found?.entries[0];
      if (entry) {
        console.warn(`[DiscordPlayer] ↪️ Extractor search was empty, yt-dlp found ${entry.id} for: ${query}`);
        const link = `https://www.youtube.com/watch?v=${entry.id}`;
        searchResult = await player.search(link, {
          requestedBy: requestedBy ?? undefined,
          searchEngine: QueryType.AUTO,
        });
        // yt-dlp's listing already names the video: no second lookup.
        if (searchResult.isEmpty()) searchResult = this.searchResultOf(link, this.buildYouTubeTrack(entry, requestedBy, this.getYouTubeExtractor()), requestedBy);
      } else if (!isHttpUrl(query)) {
        // YouTube itself has an empty page for these words; YouTube Music may still know the song.
        const song = await songForWords(query);
        if (song) {
          console.log(`[DiscordPlayer] ↪️ YouTube had nothing, YouTube Music found "${song.title}" (${song.id}) for: ${query}`);
          const listing: PlaylistEntry = { id: song.id, title: song.title, duration: song.durationSec, uploader: song.artists.join(", ") || null };
          searchResult = this.searchResultOf(`https://www.youtube.com/watch?v=${song.id}`, this.buildYouTubeTrack(listing, requestedBy, this.getYouTubeExtractor()), requestedBy);
        }
      }
    }

    // A YouTube video link the extractor could not describe (bot check on
    // the server's IP): build the track from the search listing; it streams
    // through the yt-dlp chain like any other.
    let videoRefused: YouTubeRefusal | null | undefined;
    if ((!searchResult || searchResult.isEmpty()) && isHttpUrl(query)) {
      const video = await this.trackForVideoLink(query, requestedBy);
      searchResult = video?.result ?? searchResult;
      videoRefused = video?.refused;
    }
    // Likewise a SoundCloud song it could not read: matched on YouTube by its name.
    if (!searchResult || searchResult.isEmpty()) {
      const song = await soundCloudSong(query);
      if (song) searchResult = this.searchResultOf(query, this.buildBridgedTrack(song, requestedBy), requestedBy);
    }

    if (!searchResult || searchResult.isEmpty()) {
      throw new PlayError("noResults", { query, ...(videoRefused ? { reason: videoRefused, site: "YouTube" } : this.linkRefusal(query)) });
    }
    return searchResult;
  }

  /**
   * A Spotify podcast link's episode: from the show's own feed, else the same
   * episode on YouTube (of 9 refused links in 10 days, 3 shows had no feed or
   * an older one of the same name; 2026-12-28). Throws PlayError("noResults",
   * reason "spotifyPodcast") when it is nowhere but on Spotify.
   */
  private async lookUpPodcast(podcast: SpotifyPodcast, requestedBy: User | null): Promise<SearchResult> {
    try {
      return await this.lookUp(podcast.query, null, searchEngineFor(podcast.query, QueryType.YOUTUBE_SEARCH), requestedBy);
    } catch (error) {
      if (!(error instanceof PlayError) || error.code !== "noResults") throw error;
      const { episode } = podcast;
      const video = episode && (await this.episodeOnYouTube(episode));
      if (!video) throw new PlayError("noResults", { query: podcast.query, reason: "spotifyPodcast" });
      console.log(`[DiscordPlayer] ↪️ No feed has "${episode.title}" (${episode.show}), YouTube does: ${video.id}`);
      const track = this.buildYouTubeTrack(video, requestedBy, this.getYouTubeExtractor());
      return this.searchResultOf(`https://www.youtube.com/watch?v=${video.id}`, track, requestedBy);
    }
  }

  /** The YouTube video of a podcast episode: YouTube's own search first, then yt-dlp's when that page had nothing that fits. */
  private async episodeOnYouTube(episode: PodcastEpisode): Promise<PlaylistEntry | null> {
    const words = episodeSearchWords(episode);
    const listed = (await searchYouTubeWithin(words, 4000, 10)).filter((video) => !video.isLive);
    const video = pickEpisodeVideo(episode, listed);
    if (video) return { id: video.id, title: video.title, duration: video.durationSec, uploader: video.author };
    const entries = (await withTimeout(this.listYouTubePlaylist(`ytsearch5:${words}`, 5), EPISODE_SEARCH_MS))?.entries ?? [];
    return pickEpisodeVideo(
      episode,
      entries.filter((entry) => !entry.live).map((entry) => ({ ...entry, author: entry.uploader, durationSec: entry.duration }))
    );
  }

  /**
   * Why a link our own extractors read gave nothing (a Twitch channel that
   * is offline, a web page that is no audio…), for the reply: `reason` and,
   * for a yt-dlp site, `site` (its name). Empty when there is no reason.
   */
  private linkRefusal(query: string): Record<string, string> {
    if (!hasOwnExtractor(query)) return {};
    const extractors = this.player?.extractors;
    const site = classifySiteUrl(query);
    if (site) {
      const reason = (extractors?.get(SiteExtractor.identifier) as SiteExtractor | undefined)?.refusalFor(query);
      return reason ? { reason, site: SITE_LABELS[site.site] } : {};
    }
    const reason = (extractors?.get(WebAudioExtractor.identifier) as WebAudioExtractor | undefined)?.refusalFor(query);
    return reason ? { reason } : {};
  }

  /**
   * The server's song rules on what a lookup found: songs over the length
   * limit go (all of them: PlayError "tooLong", or "unknownLength" for episodes and recordings with none), and a song already playing
   * or queued in `duplicatesIn` is refused (PlayError "duplicate").
   */
  private songRules(tracks: Track[], rules: { maxDurationMs: number; duplicatesIn: GuildQueue | null }): Track[] {
    let allowed = tracks;
    if (rules.maxDurationMs > 0) {
      allowed = tracks.filter((t) => fitsLengthLimit(t, rules.maxDurationMs));
      if (allowed.length === 0) throw new PlayError(lengthRefusal(tracks), { max: rules.maxDurationMs, kind: unknownLengthKind(tracks) });
    }
    const queue = rules.duplicatesIn;
    if (queue) {
      const url = allowed[0].url;
      const already = queue.currentTrack?.url === url || queue.tracks.some((t) => t.url === url);
      if (already) throw new PlayError("duplicate", { title: allowed[0].title });
    }
    return allowed;
  }

  /**
   * One song for `queue` that is not queued yet (a /party vote nomination:
   * it joins the queue only if it wins), looked up as /play would and held
   * to the same song rules. A playlist or album link stands for its first
   * song. Throws a PlayError.
   */
  public async findSong(queue: GuildQueue, query: string, options: { requestedBy?: User | null; ignoreDurationLimit?: boolean }): Promise<Track> {
    if (!this.player) throw new PlayError("noResults", { query });
    const trimmed = await this.followLiveLink(await plainLink(query.trim()));
    const podcast = await spotifyPodcast(trimmed);
    const normalized = podcast?.query ?? trimmed;
    const bridged = await bridgeLink(normalized, 1);
    refuseBridged(bridged, normalized);
    const bridgedSong = bridged?.kind === "song" ? bridged.song : bridged?.kind === "collection" ? bridged.songs[0] ?? null : null;
    const requestedBy = options.requestedBy ?? null;
    const result = podcast
      ? await this.lookUpPodcast(podcast, requestedBy)
      : await this.lookUp(normalized, bridgedSong, searchEngineFor(normalized, QueryType.YOUTUBE_SEARCH), requestedBy);
    const settings = await this.settingsFor(queue.guild.id);
    const [track] = this.songRules([result.tracks[0]], {
      maxDurationMs: options.ignoreDurationLimit ? 0 : (settings?.maxSongDuration ?? 0) * 1000,
      duplicatesIn: settings?.preventDuplicates ? queue : null,
    });
    return track;
  }

  /**
   * Play a track in a voice channel
   * This is the main method for instant playback
   */
  public async play(
    voiceChannel: GuildMember["voice"]["channel"],
    query: string,
    textChannel: TextChannel,
    audioBitrate: number = 128, // Default 128kbps for free users
    playlistLimit: number = 100, // Room left in the queue: the most playlist entries to enqueue
    options: PlayOptions = {}
  ): Promise<PlayResult | null> {
    if (!this.player || !voiceChannel) {
      console.error("[DiscordPlayer] Player not initialized or no voice channel");
      return null;
    }

    if (this.player.extractors.store.size === 0) {
      console.error("[DiscordPlayer] ❌ No extractors available! Cannot play.");
      throw new Error("No extractors registered. Please restart the bot.");
    }

    const guildId = voiceChannel.guild.id;
    const requestedBy = options.requestedBy ?? textChannel.client.user;

    // Drop share/tracking params (YouTube Music always adds &si=).
    // QueryResolver rebuilds any multi-param YouTube link as /watch, which
    // without a video id resolves to nothing — playlists silently vanish.
    query = await this.followLiveLink(await plainLink(query.trim()));
    // A Spotify episode or show link plays from the show's own feed (as /podcast does).
    const podcast = options.song ? null : await spotifyPodcast(query);
    if (podcast) query = podcast.query;

    console.log(`[DiscordPlayer] 🔍 Searching: ${query}`);
    const startTime = Date.now();

    // Listings ask for one entry more than fits: getting it tells that some were left out.
    const room = Math.max(1, playlistLimit);
    // Spotify / Apple Music / Deezer / Tidal: read real metadata and match on YouTube.
    const bridged = options.song ? { kind: "song" as const, song: options.song, query } : await bridgeLink(query, room + 1);
    refuseBridged(bridged, query);

    // A local audio file (e.g. generated TTS) goes to LocalFileExtractor.
    const isLocalFile = isLocalFileQuery(query, options);

    const settings = await this.settingsFor(guildId);
    const maxDurationMs = options.ignoreDurationLimit ? 0 : (settings?.maxSongDuration ?? 0) * 1000;

    const existing = this.getQueue(guildId);
    const live = existing && !existing.deleted ? existing : null;
    if (live) this.raiseAudioTier(live, audioBitrate);
    /**
     * Mark new songs with their place in the line (utils/queueOrder) and put
     * the ones with a place into the running queue. Reads the queue again:
     * the lookup may have taken seconds and the last song ended meanwhile, and
     * songs inserted into a queue that went quiet would never play. With no
     * running queue, the normal path starts them.
     */
    const place = (tracks: Track[]): Placed => {
      const running = this.runningQueue(guildId);
      const waiting = running?.tracks.toArray() ?? [];
      const plan = planPlacement(waiting, tracks.length, { next: options.next, priority: options.priority, requesterId: requestedBy?.id });
      markPlacement(tracks.slice(0, plan.marked), plan.placement);
      if (!running) return { queue: null, position: 0 };
      if (plan.index === null) return { queue: null, position: waiting.length + 1 };
      const index = plan.index;
      tracks.slice(0, plan.marked).forEach((track, i) => running.insertTrack(track, index + i));
      const rest = tracks.slice(plan.marked);
      if (rest.length > 0) running.addTrack(rest);
      return { queue: running, position: index + 1 };
    };

    const queueMetadata: QueueMetadata = {
      channel: textChannel,
      audioBitrate,
    };

    const playOptions: Parameters<Player["play"]>[2] = {
      nodeOptions: await this.buildNodeOptions(settings, queueMetadata),
      requestedBy: requestedBy ?? undefined,
      connectionOptions: {
        deaf: true,
      },
    };

    // YouTube playlists (and channels) never reach the extractor: youtubei.js
    // can no longer parse them, so yt-dlp supplies the track list instead.
    if (DiscordPlayerService.isYouTubeListing(query)) {
      const expanded = await this.listYouTubePlaylist(query, room + 1);
      if (expanded && expanded.entries.length > 0) {
        if (maxDurationMs > 0) {
          expanded.entries = expanded.entries.filter((e) => !e.duration || e.duration * 1000 <= maxDurationMs);
          if (expanded.entries.length === 0) throw new PlayError("tooLong", { max: maxDurationMs });
        }
        // Asked for one entry more than fits: a playable one past the room means some were left out.
        const overflow = expanded.entries.length > room ? { total: null } : undefined;
        expanded.entries = expanded.entries.slice(0, room);
        const result = await this.playExpandedPlaylist(
          voiceChannel,
          query,
          expanded,
          playOptions,
          requestedBy,
          audioBitrate,
          startTime,
          place
        );
        return { ...result, added: result.searchResult.tracks.length, overflow };
      }
      console.warn("[DiscordPlayer] ⚠️ yt-dlp found no playlist entries, falling back to the extractor");
    }

    if (bridged?.kind === "collection") {
      return this.playBridgedCollection(voiceChannel, bridged, playOptions, requestedBy, maxDurationMs, room, place);
    }

    // A station, an episode, a yt-dlp site's page or a direct link only ever goes to its own extractor: never searched for on YouTube.
    const searchEngine = isLocalFile ? QueryType.FILE : searchEngineFor(query, options.searchEngine ?? QueryType.YOUTUBE_SEARCH);
    const searchResult = podcast
      ? await this.lookUpPodcast(podcast, requestedBy)
      : await this.lookUp(query, bridged?.kind === "song" ? bridged.song : null, searchEngine, requestedBy);
    const playlist = searchResult.playlist ?? null;
    let tracks = this.songRules(playlist ? [...searchResult.tracks] : [searchResult.tracks[0]], {
      maxDurationMs,
      // A playlist may repeat what is queued; a single song may not, where the server says so.
      duplicatesIn: !playlist && settings?.preventDuplicates ? live : null,
    });

    const overflow = tracks.length > room ? { total: tracks.length } : undefined;
    tracks = tracks.slice(0, room);
    searchResult.setTracks(tracks);

    // Play next / priority: into the running queue at their place.
    const placed = place(tracks);
    if (placed.queue) {
      console.log(`[DiscordPlayer] ⏭️ Queued at #${placed.position} (${tracks.length}) in ${Date.now() - startTime}ms`);
      return { track: tracks[0], queue: placed.queue, searchResult, playlist, added: tracks.length, position: placed.position, overflow };
    }

    const result = await this.player.play(voiceChannel, searchResult, playOptions);

    const loadTime = Date.now() - startTime;
    if (playlist) {
      console.log(`[DiscordPlayer] ⚡ Loaded playlist in ${loadTime}ms: ${playlist.title} (${tracks.length} tracks) @ ${audioBitrate}kbps`);
    } else {
      console.log(`[DiscordPlayer] ⚡ Loaded in ${loadTime}ms: ${result.track.title} @ ${audioBitrate}kbps`);
    }

    return {
      track: result.track,
      queue: result.queue,
      searchResult: result.searchResult,
      playlist,
      added: tracks.length,
      position: placed.position,
      overflow,
    };
  }

  /** The guild's queue while a song is on (playing or paused), else null. */
  private runningQueue(guildId: string): GuildQueue | null {
    const queue = this.getQueue(guildId);
    return queue && !queue.deleted && hasSongOn(queue) ? queue : null;
  }

  /**
   * Get the queue for a guild
   */
  public getQueue(guildId: string): GuildQueue | null {
    if (!this.player) return null;
    return this.player.nodes.get(guildId) || null;
  }

  /**
   * Skip the current track
   */
  public skip(guildId: string): boolean {
    const queue = this.getQueue(guildId);
    if (!queue) return false;
    queue.node.skip();
    return true;
  }

  /**
   * Pause playback
   */
  public pause(guildId: string): boolean {
    const queue = this.getQueue(guildId);
    if (!queue) return false;
    queue.node.pause();
    return true;
  }

  /**
   * Resume playback
   */
  public resume(guildId: string): boolean {
    const queue = this.getQueue(guildId);
    if (!queue) return false;
    queue.node.resume();
    return true;
  }

  /**
   * Stop playback and clear queue
   */
  public stop(guildId: string): boolean {
    const queue = this.getQueue(guildId);
    if (!queue) return false;
    queue.delete();
    return true;
  }

  /**
   * Set volume (0-100)
   */
  public setVolume(guildId: string, volume: number): boolean {
    const queue = this.getQueue(guildId);
    if (!queue) return false;
    queue.node.setVolume(Math.min(100, Math.max(0, volume)));
    return true;
  }
}

// Export singleton getter for convenience
export function useDiscordPlayer(): DiscordPlayerService {
  return DiscordPlayerService.getInstance();
}
