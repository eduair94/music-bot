/**
 * @fileoverview Shared Types for Music Bot
 * 
 * This module contains all shared TypeScript interfaces and types
 * used across the bot, dashboard, and worker processes.
 * 
 * @module shared/types
 */

// ============================================================================
// PREMIUM TIERS
// ============================================================================

/**
 * Available premium tier levels
 */
export type PremiumTier = "free" | "basic" | "pro" | "enterprise";

/**
 * Premium tier configuration
 */
export interface PremiumTierConfig {
  /** Tier identifier */
  tier: PremiumTier;
  /** Display name */
  name: string;
  /** Minimum pledge in cents */
  minPledgeCents: number;
  /** Maximum linked bots allowed */
  maxLinkedBots: number;
  /** Audio bitrate in kbps */
  audioBitrate: number;
  /** Access to audio filters */
  audioFilters: boolean;
  /** Access to 24/7 mode */
  stayMode: boolean;
}

/**
 * Premium tier limits configuration
 */
export const PREMIUM_TIERS: Record<PremiumTier, PremiumTierConfig> = {
  free: {
    tier: "free",
    name: "Free",
    minPledgeCents: 0,
    maxLinkedBots: 0,
    audioBitrate: 128,
    audioFilters: false,
    stayMode: false,
  },
  // Patreon sells exactly two plans today: Free and this one, "Founder / Beta
  // Tester" at $3. `pro` and `enterprise` stay defined because stored patron
  // documents and the linked-bot limits index by tier name, but nothing
  // user-facing may advertise them until they exist on Patreon.
  basic: {
    tier: "basic",
    name: "Founder / Beta Tester",
    minPledgeCents: 300,
    maxLinkedBots: 1,
    audioBitrate: 320,
    audioFilters: true,
    stayMode: true,
  },
  pro: {
    tier: "pro",
    name: "Pro",
    minPledgeCents: 1000,
    maxLinkedBots: 3,
    audioBitrate: 256,
    audioFilters: true,
    stayMode: true,
  },
  enterprise: {
    tier: "enterprise",
    name: "Enterprise",
    minPledgeCents: 2500,
    maxLinkedBots: 10,
    audioBitrate: 320,
    audioFilters: true,
    stayMode: true,
  },
};

// ============================================================================
// GUILD SETTINGS
// ============================================================================

/**
 * Premium features configuration for a guild
 */
export interface GuildPremiumSettings {
  /** Whether premium is enabled */
  enabled: boolean;
  /** Premium tier level */
  tier: PremiumTier;
  /** When premium expires (null = never) */
  expiresAt: Date | null;
  /** Max concurrent listeners (0 = unlimited) */
  maxConcurrentListeners: number;
  /** Allow custom bot branding */
  customBranding: boolean;
  /** Priority support access */
  prioritySupport: boolean;
  /** Access to analytics */
  analytics: boolean;
}

/**
 * Guild settings interface
 * Defines all customizable settings per Discord server
 */
/** 24/7 mode state for a guild. */
export interface IStay247Settings {
  enabled: boolean;
  /** Voice channel the bot keeps (re)joining */
  voiceChannelId: string | null;
  /** Text channel for the player panel after a rejoin */
  textChannelId: string | null;
  /** Who turned it on; their entitlement keeps it running */
  enabledBy: string | null;
  enabledAt: Date | null;
}

/** Per-server fleet settings, keyed by instance number ("2", "3", …). */
export interface IFleetSettings {
  /** Voice channel an instance is pinned to ("Bypass 2 serves #Gaming"). */
  bindings?: Record<string, string | null>;
  /** 24/7 state of instances 2+ (instance 1 keeps the top-level `stay247`). */
  stay247?: Record<string, IStay247Settings>;
}

export interface IGuildSettings {
  /** Discord guild ID */
  guildId: string;

  // Channel Restrictions
  /** Voice channels where bot can play (empty = all) */
  allowedVoiceChannels: string[];
  /** Text channels where commands work (empty = all) */
  allowedTextChannels: string[];
  /** Channel for bot logs */
  logChannelId: string | null;

  // Role Permissions
  /** DJ role for restricted commands */
  djRoleId: string | null;
  /** Admin role for settings changes */
  adminRoleId: string | null;

  // Playback Settings
  /** Default volume (0-100) */
  defaultVolume: number;
  /** Maximum allowed volume (0-100) */
  maxVolume: number;
  /** Maximum songs in queue */
  maxQueueSize: number;
  /** Maximum song duration in seconds (0 = unlimited) */
  maxSongDuration: number;

  // Behavior Settings
  /** Announce songs in text channel */
  announceNowPlaying: boolean;
  /** "Did you know?" tips with a feature clip on the 3rd song (unset = on). */
  tips?: boolean;
  /** Level-up posts in the music channel (services/levels; unset = on). */
  levelUps?: boolean;
  /** Never stored: these are the defaults, because the server's own settings could not be read. */
  unread?: boolean;
  /** Text channel the player panel lives in, edited in place (/settings player); unset = the channel the music was started from. */
  playerChannelId?: string | null;
  /** Seconds each song fades in and out (services/crossfade; 0 or unset = off, at most 12). */
  crossfadeSeconds?: number;
  /** Leave when voice channel is empty */
  autoLeaveEmpty: boolean;
  /** Seconds before leaving empty channel */
  autoLeaveTimeout: number;
  /** Prevent duplicate songs in queue */
  preventDuplicates: boolean;
  /** Vote skip percentage (0-100) */
  voteSkipPercentage: number;
  /** Keep queuing related tracks when the queue runs out */
  autoplay?: boolean;
  /** Party mode: every song opens a vote on the next one while 2+ people listen (services/partyVote.ts; unset = off). */
  partyMode?: boolean;
  /** How long a vote on a live stream stays open, in seconds (30-600; unset = 120). */
  partyLiveSeconds?: number;
  /** Set once maxQueueSize is a choice rather than the old default of 100 (GuildSettingsService.migrateQueueLimit). */
  queueLimitMigrated?: boolean;
  /** 24/7: stay connected and rejoin after restarts */
  stay247?: IStay247Settings;
  /** Multi-bot fleet (see shared/fleet.ts) */
  fleet?: IFleetSettings;

  // Premium Features
  /** Premium configuration */
  premium: GuildPremiumSettings;

  // Blacklist
  /** User IDs that can't use the bot */
  blacklistedUsers: string[];
  /** Keywords/URLs that are blocked */
  blacklistedSongs: string[];
  /** Artist names that are blacklisted */
  blacklistedAuthors?: string[];
  /** Title keywords that are blacklisted */
  blacklistedTitles?: string[];
  /** Commands that are disabled */
  disabledCommands?: string[];
  /** Feature modules the server turned off (modules/registry.ts names, e.g. "economy"). */
  disabledModules?: string[];

  /** Command permissions for roles */
  permissions?: Record<string, { allowed: string[]; denied: string[] }>;

  /** Permission rules per action group (shared/permissions.ts). Absent = derived from djRoleId. */
  permissionConfig?: import("../permissions").PermissionConfig | null;

  /** The last quick setup and its undo snapshot (shared/quickSetup.ts). Null until one ran. */
  quickSetup?: import("../quickSetup").QuickSetupRecord | null;

  /** Custom command prefixes */
  prefixes?: string[];
  
  /** Custom play mappings/shortcuts */
  mappings?: Record<string, string>;

  // Customization
  /** Server language ("auto" = each user's Discord language) */
  language: string;
  /** Custom embed color (hex) */
  embedColor: string;

  // Analytics
  /** Total songs played in this guild */
  totalSongsPlayed: number;
  /** Total playback time in seconds */
  totalPlaytime: number;

  // Timestamps
  createdAt: Date;
  updatedAt: Date;
}

// ============================================================================
// PLAYBACK STATE
// ============================================================================

/**
 * Where a playing track comes from: its service, a yt-dlp site (Bandcamp,
 * Vimeo, Twitch, Mixcloud, Newgrounds), an internet radio station, a podcast
 * episode, a file, or "unknown" (a direct link to audio among them).
 */
export const TRACK_SOURCES = [
  "youtube",
  "spotify",
  "soundcloud",
  "bandcamp",
  "vimeo",
  "twitch",
  "mixcloud",
  "newgrounds",
  "radio",
  "podcast",
  "file",
  "unknown"
] as const;

export type TrackSource = (typeof TRACK_SOURCES)[number];

/**
 * Loop mode options
 */
export type LoopMode = "off" | "track" | "queue";

/**
 * Track information
 */
export interface ITrack {
  /** Track title */
  title: string;
  /** Track artist/author */
  author: string;
  /** Track URL */
  url: string;
  /** Thumbnail URL */
  thumbnail: string;
  /** Duration in milliseconds */
  duration: number;
  /** Who requested the track */
  requestedBy: {
    id: string;
    username: string;
    avatar: string | null;
  };
  /** Track source platform */
  source: TrackSource;
}

/**
 * Real-time playback state for a guild
 */
export interface IPlaybackState {
  /** Discord guild ID */
  guildId: string;
  /** Whether bot is connected to voice */
  isConnected: boolean;
  /** Current voice channel ID */
  voiceChannelId: string | null;
  /** Voice channel name */
  voiceChannelName: string | null;
  /** Text channel for responses */
  textChannelId: string | null;
  /** Whether music is playing */
  isPlaying: boolean;
  /** Whether playback is paused */
  isPaused: boolean;
  /** Current volume (0-100) */
  volume: number;
  /** Currently playing track */
  currentTrack: ITrack | null;
  /** Current position in ms */
  currentPosition: number;
  /** Upcoming tracks */
  queue: ITrack[];
  /** Total queue size */
  queueSize: number;
  /** Current loop mode */
  loopMode: LoopMode;
  /** Audio bitrate in kbps */
  audioBitrate: number;
  /** Last state update time */
  lastUpdated: Date;
  /** When playback started */
  playbackStartedAt: Date | null;
  /** Fleet instance that owns this state (missing on pre-fleet documents = 1) */
  instance?: number;
  /** Epoch ms when currentPosition was measured */
  positionAt?: number;
  /** Autoplay on for this session */
  autoplay?: boolean;
  /** Active audio effects */
  filters?: string[];
  /** People (not bots) in the voice channel */
  listeners?: number;
}

// ============================================================================
// BOT COMMANDS
// ============================================================================

/**
 * Player command types
 */
export type PlayerCommandType =
  // Basic playback
  | "play"
  | "pause"
  | "resume"
  | "skip"
  | "stop"
  | "volume"
  | "shuffle"
  | "loop"
  | "loopqueue"
  | "seek"
  // Queue management
  | "queue"
  | "clear"
  | "remove"
  | "move"
  | "skipto"
  | "jump"
  // Audio settings
  | "bassboost"
  | "nightcore"
  | "speed"
  | "setbitrate"
  | "resetbitrate"
  // Navigation
  | "forward"
  | "rewind"
  | "replay"
  | "previous"
  | "wind"
  // Session
  | "join"
  | "leave"
  | "autoplay"
  // Info
  | "nowplaying"
  | "lyrics"
  | "history"
  | "recentlyplayed"
  // Playlist/Save
  | "save"
  | "playlist"
  // 24/7 for a fleet instance (/247 in a channel another instance serves)
  | "stay247"
  // /party vote for a fleet instance: open a vote on its next song, or nominate one
  | "partyvote"
  // Listen along (/follow), handed to an instance with the Presence Intent
  | "follow"
  // Premium/Boost
  | "premium"
  | "claim"
  | "transfer"
  // Repeat
  | "repeat"
  // Audio effects
  | "filter"
  // Search
  | "search";

/**
 * Player commands the bot executes from the `botcommands` bus (dashboard v2
 * contract, also used by the primary to forward work to fleet instances).
 * Both BotCommand models validate `command` against this list.
 */
export const BUS_COMMANDS = [
  "play", "pause", "resume", "skip", "previous", "stop", "volume", "seek", "shuffle", "loop",
  "autoplay", "filter", "remove", "move", "skipto", "clear", "join", "leave", "search", "stay247", "partyvote", "follow"
] as const satisfies readonly PlayerCommandType[];

export type BusCommand = (typeof BUS_COMMANDS)[number];

/**
 * Linked bot control command types
 */
export type LinkedBotCommandType =
  | "linked_bot_start"
  | "linked_bot_stop"
  | "linked_bot_restart";

/**
 * All command types
 */
/** Owner-only administrative commands (guild-less, like linked-bot commands) */
export type AdminCommandType = "admin_resync";

export type BotCommandType = PlayerCommandType | LinkedBotCommandType | AdminCommandType;

/**
 * Command status
 */
export type CommandStatus = "pending" | "processing" | "completed" | "failed";

/** A stored collection track as the bus carries it (duration in seconds). */
export interface BusCollectionTrack {
  title: string;
  author?: string;
  url: string;
  thumbnail?: string;
  duration?: number;
}

/**
 * Parameters for bot commands
 */
export interface BotCommandParams {
  /** Search query for play command */
  query?: string;
  /** Volume level (0-100) */
  volume?: number;
  /** Loop mode to set */
  loopMode?: LoopMode;
  /** Position in queue */
  position?: number;
  /** Source position for move */
  from?: number;
  /** Target position for move */
  to?: number;
  /** Seek position in seconds */
  seconds?: number;
  /** Voice channel to join */
  voiceChannelId?: string;
  /** Text channel for the player card (fleet dispatch) */
  textChannelId?: string;
  /** Toggle target for autoplay/filter (missing = toggle); follow: start (true) or stop (false) */
  enabled?: boolean;
  /** Effect name for filter ("nightcore", "8d", "bassboost", "clear", …) */
  name?: string;
  /** Bass boost level for filter name "bassboost" */
  level?: "off" | "low" | "medium" | "high";
  /** Queue positions (0-based) for a multi-remove */
  positions?: number[];
  /** play: insert at the front of the queue */
  next?: boolean;
  /** play: skip the current song once queued next (/playnow) */
  now?: boolean;
  /** play: start at once over a song autoplay picked by itself (a plain /play the primary handed over) */
  overAutoplay?: boolean;
  /**
   * skip: /skip force forwarded by the primary, which already applied the DJ
   * rule. A song on loop is moved on from (its loop is turned off).
   */
  force?: boolean;
  /** play: turn autoplay on afterwards (/radio) */
  autoplay?: boolean;
  /**
   * play: start this radio session afterwards (/radio station or AI DJ).
   * Shape: RadioRequest in services/radio.ts (bot-only, so typed loosely here).
   */
  radio?: { kind: "song" | "station" | "ai"; label: string; [key: string]: unknown };
  /** play: search source ("youtube" | "soundcloud") */
  source?: string;
  /**
   * play: several songs handed to a fleet instance (a saved collection, or
   * picks from the history). `query` is the first song; these tracks are
   * queued after it without searching up front. `name` titles the result.
   */
  savedCollection?: { name: string; tracks: BusCollectionTrack[] };
  /** Language for the result message (Discord locale of the requester) */
  locale?: string;
}

/**
 * Command sent from dashboard to bot
 */
export interface IBotCommand {
  /** Guild ID (for player commands) */
  guildId?: string;
  /** Fleet instance that must run it (missing = 1) */
  instance?: number;
  /** User who sent command */
  userId?: string;
  /** Bot ID (for linked bot commands) */
  botId?: string;
  /** Command type string (alternative to command) */
  type?: string;
  /** Command type */
  command?: BotCommandType;
  /** Command parameters */
  params?: BotCommandParams;
  /** Execution status */
  status: CommandStatus;
  /** Result message */
  result?: string;
  /** Structured result (e.g. search: { results }) */
  data?: unknown;
  /** Error message */
  error?: string;
  /** When command was created */
  createdAt: Date;
  /** When command was processed */
  processedAt?: Date;
  /** Who requested the command */
  requestedBy?: {
    id: string;
    username: string;
  };
}

// ============================================================================
// LINKED BOTS
// ============================================================================

/**
 * Linked bot status
 */
export type LinkedBotStatus = "offline" | "starting" | "online" | "error" | "stopped";

/**
 * Linked bot configuration
 */
export interface ILinkedBot {
  /** Owner's Discord ID */
  ownerId: string;
  /** Owner's Discord username */
  ownerUsername: string;
  /** Bot's Discord ID */
  botId: string;
  /** Bot's Discord username */
  botUsername: string;
  /** Bot's avatar hash */
  botAvatar: string | null;
  /** Encrypted bot token */
  encryptedToken: string;
  /** Encryption IV */
  tokenIv: string;
  /** Current bot status */
  status: LinkedBotStatus;
  /** Last status change time */
  lastStatusChange: Date;
  /** Last error message */
  lastError: string | null;
  /** Process ID if running */
  processId: string | null;
  /** Guilds the bot can operate in */
  allowedGuilds: string[];
  /** Number of guilds bot is in */
  totalGuilds: number;
  /** Total songs played */
  totalSongsPlayed: number;
  /** Total playtime in seconds */
  totalPlaytime: number;
  /** Creation timestamp */
  createdAt: Date;
  /** Last update timestamp */
  updatedAt: Date;
}

// ============================================================================
// PATREON INTEGRATION
// ============================================================================

/**
 * Patron status types
 */
export type PatronStatus = "active_patron" | "declined_patron" | "former_patron" | "not_patron";

/**
 * Patreon user information
 */
export interface IPatreonUser {
  /** Discord user ID */
  discordId: string;
  /** Patreon user ID */
  patreonId: string;
  /** Patreon email */
  email?: string;
  /** Patreon full name */
  fullName?: string;
  /** Patreon tier ID */
  tierId?: string;
  /** Tier display name */
  tierTitle?: string;
  /** Current patron status */
  patronStatus: PatronStatus;
  /** Pledge amount in cents */
  pledgeAmountCents: number;
  /** Lifetime support in cents */
  lifetimeSupportCents: number;
  /** Last charge date */
  lastChargeDate?: Date;
  /** Last charge status */
  lastChargeStatus?: string;
  /** Is currently premium */
  isPremium: boolean;
  /** Is founder tier */
  isFounder: boolean;
  /** Audio bitrate setting */
  audioBitrate: number;
  /** Custom bot name */
  customBotName?: string;
  /** Creation timestamp */
  createdAt: Date;
  /** Last update timestamp */
  updatedAt: Date;
}

// ============================================================================
// DISCORD API TYPES
// ============================================================================

/**
 * Discord guild (server) information
 */
export interface DiscordGuild {
  /** Guild ID */
  id: string;
  /** Guild name */
  name: string;
  /** Guild icon hash */
  icon: string | null;
  /** Whether user owns the guild */
  owner: boolean;
  /** User's permissions in guild */
  permissions: string;
  /** Guild features */
  features: string[];
}

/**
 * Guild with bot presence info
 */
export interface GuildWithBot extends DiscordGuild {
  /** Whether our bot is in the guild */
  botInGuild: boolean;
  /** Whether user can manage the guild */
  hasManagePermission: boolean;
}

/**
 * Discord channel information
 */
export interface DiscordChannel {
  /** Channel ID */
  id: string;
  /** Channel name */
  name: string;
  /** Channel type (0=text, 2=voice) */
  type: number;
  /** Position in channel list */
  position: number;
  /** Parent category ID */
  parent_id: string | null;
}

/**
 * Discord role information
 */
export interface DiscordRole {
  /** Role ID */
  id: string;
  /** Role name */
  name: string;
  /** Role color (integer) */
  color: number;
  /** Position in role list */
  position: number;
  /** Role permissions */
  permissions: string;
  /** Whether role is managed by integration */
  managed: boolean;
}

// ============================================================================
// UTILITY TYPES
// ============================================================================

/**
 * API response wrapper
 */
export interface ApiResponse<T = unknown> {
  /** Whether request was successful */
  success: boolean;
  /** Response data */
  data?: T;
  /** Error message if failed */
  error?: string;
  /** Additional message */
  message?: string;
}

/**
 * Pagination parameters
 */
export interface PaginationParams {
  /** Page number (1-indexed) */
  page: number;
  /** Items per page */
  limit: number;
}

/**
 * Paginated response
 */
export interface PaginatedResponse<T> {
  /** Items for current page */
  items: T[];
  /** Total item count */
  total: number;
  /** Current page */
  page: number;
  /** Items per page */
  limit: number;
  /** Total pages */
  totalPages: number;
  /** Has next page */
  hasNext: boolean;
  /** Has previous page */
  hasPrev: boolean;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Get premium tier from pledge amount
 * @param pledgeCents - Pledge amount in cents
 * @returns Premium tier
 */
export function getTierFromPledge(pledgeCents: number): PremiumTier {
  if (pledgeCents >= PREMIUM_TIERS.enterprise.minPledgeCents) return "enterprise";
  if (pledgeCents >= PREMIUM_TIERS.pro.minPledgeCents) return "pro";
  if (pledgeCents >= PREMIUM_TIERS.basic.minPledgeCents) return "basic";
  return "free";
}

/**
 * Get maximum linked bots for a pledge amount
 * @param pledgeCents - Pledge amount in cents
 * @returns Maximum linked bots allowed
 */
export function getMaxLinkedBots(pledgeCents: number): number {
  const tier = getTierFromPledge(pledgeCents);
  return PREMIUM_TIERS[tier].maxLinkedBots;
}

/** The bot owner can run this many private bots (testing, support). */
export const OWNER_LINKED_BOTS = 10;

/**
 * How many private bots a user may run: none without an active Premium
 * membership, at least one with any paid tier, more on higher pledges. The
 * bot (when it starts or sweeps them) and the dashboard (when linking) both
 * apply this rule.
 */
export function linkedBotAllowance(
  patron: Pick<IPatreonUser, "isPremium" | "pledgeAmountCents"> | null | undefined,
  isOwner = false
): number {
  if (isOwner) return OWNER_LINKED_BOTS;
  if (!patron?.isPremium) return 0;
  return Math.max(1, getMaxLinkedBots(patron.pledgeAmountCents ?? 0));
}

/**
 * Get audio bitrate for a tier
 * @param tier - Premium tier
 * @returns Audio bitrate in kbps
 */
export function getAudioBitrate(tier: PremiumTier): number {
  return PREMIUM_TIERS[tier].audioBitrate;
}

/**
 * Format duration from milliseconds to human readable
 * @param ms - Duration in milliseconds
 * @returns Formatted duration string (e.g., "3:45")
 */
export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Validate Discord snowflake ID
 * @param id - ID to validate
 * @returns Whether ID is valid
 */
export function isValidSnowflake(id: string): boolean {
  return /^\d{17,19}$/.test(id);
}

// ============ Admin Telemetry ============

/** Written by the bot to Redis `bot:status` every 20 s (TTL 60 s). Superset of the old status object. */
export interface IBotHeartbeat {
  online: true;
  id: string;
  username: string;
  avatar: string | null;
  /** ISO — process start */
  startedAt: string;
  /** ISO — this tick */
  ts: string;
  uptimeSec: number;
  guildCount: number;
  memberCount: number;
  ws: { ping: number; status: number };
  queues: {
    total: number;
    playing: number;
    paused: number;
    voiceConnections: number;
    /** People (not bots) in the voice channels this instance is playing in. Missing before 2026-11-28. */
    listeners?: number;
  };
  process: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
    /** Memory of C++ objects bound to JS, Buffers included. Missing before 2026-12-28. */
    external?: number;
    /** The Buffers' share of `external`. Missing before 2026-12-28. */
    arrayBuffers?: number;
    cpuPercent: number;
    node: string;
    platform: string;
    pid: number;
  };
  versions: { bot: string; discordJs: string; discordPlayer: string; ytDlp: string | null };
  services: { mongo: boolean; patreon: boolean; debugPanel: boolean };
  lastError?: { ts: string; scope: string; message: string };
}

export type BotEventKind = "command" | "track" | "guild" | "error" | "game" | "feedback" | "pass";
/**
 * "finish": the song played to its end. A skipped song gets a "skip" and no "finish".
 * "stop": the queue was deleted mid-song (/stop, everyone left, kicked from voice, a restart).
 * "resume": the song a restart cut is back (services/resume): the same play going on, not a new "start".
 */
export type TrackEventType = "start" | "resume" | "finish" | "skip" | "error" | "stop";
export type GuildEventType = "join" | "leave" | "setup_applied" | "setup_undone" | "tip_shown" | "tip_followed" | "voice_lost" | "voice_slow";
/** What a command waited for when not for its member to join voice: a voice channel the bot may enter. */
export type WaitReason = "channel";
/** Why the bot left its voice channel without being told to (services/voiceLoss): a `voice_lost` event's `reason`. */
export type VoiceLossCause = "member" | "channelDeleted" | "connectionLost" | "removed";
/** "lastfm": a scrobble or now-playing call Last.fm refused (services/lastfm). */
export type ErrorScope = "command" | "player" | "process" | "lastfm" | "listenbrainz";

export interface CommandBotEvent {
  kind: "command";
  ts: Date;
  guildId: string;
  userId: string;
  command: string;
  subcommand?: string;
  ok: boolean;
  durationMs: number;
  error?: string;
  /** Handled refusal code (ok stays true): "notInVoice", "noResults", a PlayError code... */
  refused?: string;
  /** How long the command waited for its member to join a voice channel; not part of `durationMs`. */
  waitedMs?: number;
  /** What the wait was for, when not for joining voice. */
  waitedFor?: WaitReason;
  /** Ms from the member sending it to Discord taking the first answer (3000 = too late). */
  ackMs?: number;
  /** The part of `ackMs` until the answer left the bot; the rest is Discord taking it. */
  ackSentMs?: number;
  /** That answer was "thinking…", given by utils/ackGuard because the command took too long. */
  autoAck?: boolean;
  /** What was searched for, on a "noResults" refusal only (max 100 chars). */
  query?: string;
}

export interface TrackBotEvent {
  kind: "track";
  ts: Date;
  guildId: string;
  event: TrackEventType;
  title: string;
  author: string;
  url: string;
  source: string;
  trackDurationMs: number;
  requestedById?: string;
  reason?: string;
  error?: string;
  /**
   * "stop", "skip" and "error": how long the song played before it was cut
   * short (absent for a song that had not started). "finish": only for a song
   * that came back after a restart, the part that played after it.
   */
  playedMs?: number;
  /** Ends: ms of the time the song was on that gave no sound (cuts). Unknown after a seek or an effect. */
  cutMs?: number;
  /** "start" of a song fetched by services/ytdlpStream: ms from asking for its audio to the first of it. */
  fetchMs?: number;
  /** Which way that audio came: "fast" (normal), "remote", "slow" or "alternate". */
  fetchedBy?: string;
  /** Why the normal way failed: "botCheck", "refused" (the video itself) or "other". */
  fetchWhy?: string;
  /** "stop": people (not bots) in the voice channel then. */
  heardBy?: number;
}

export interface GuildBotEvent {
  kind: "guild";
  ts: Date;
  guildId: string;
  event: GuildEventType;
  name: string;
  memberCount: number;
  /** `setup_applied` / `setup_undone` only: the quick-setup preset ("friends" | "community" | "djs"). */
  preset?: string;
  /** `tip_shown` / `tip_followed` only: the feature the tip taught ("lyrics" | "radio" | "guess" | "panel"). */
  feature?: string;
  /** `tip_followed` only: when the tip was shown, so follow-through is counted per week of tips. */
  shownAt?: Date;
  /** `voice_lost` only: why the bot left its voice channel (a member disconnected it, the channel went, the connection failed, the bot was removed). */
  reason?: VoiceLossCause;
  /** `voice_slow` only: where a new voice connection was stuck ("signalling", "connecting:2"; services/voiceReady). */
  stuck?: string;
  /** `voice_slow` only: how many times the UDP handshake's datagram was sent again. */
  resends?: number;
  /** `voice_slow` only: how many times the bot left the channel and joined it again. */
  rejoins?: number;
  /** `voice_slow` only: ms from joining until the connection was ready; absent = it never was. */
  readyMs?: number;
}

export interface ErrorBotEvent {
  kind: "error";
  ts: Date;
  guildId?: string;
  scope: ErrorScope;
  message: string;
  stack?: string;
  command?: string;
  track?: string;
}

/**
 * Where a guess-the-song game was started from ("stop" = the Stop the music
 * and start the game button, "weekly" = the weekly Top 50 post's button).
 */
export type GameSource = "command" | "panel" | "again" | "stop" | "weekly";

/** A game that actually began (its intro was posted); refused starts are not recorded. */
export interface GameBotEvent {
  kind: "game";
  ts: Date;
  guildId: string;
  userId: string;
  game: "guess";
  event: "start";
  source: GameSource;
  rounds: number;
  genre: string;
}

/**
 * One-tap feedback (services/feedback): "asked" when a card offering it was
 * posted (the ended player card, the day-3 check-in), "answered" for every
 * stored answer. The text itself lives in `feedbacks`, not here.
 */
export interface FeedbackBotEvent {
  kind: "feedback";
  ts: Date;
  guildId: string;
  userId?: string;
  event: "asked" | "answered";
  source: "session" | "checkin";
  rating?: "up" | "down";
  /** 👎 answers: what went wrong (FEEDBACK_REASONS); "suggestion" for a check-in idea. */
  reason?: string;
}

/** Where a Pass was opened from: /pass, the playing card, its last card, a badge post, or a badge sheet somebody showed. */
export type PassSource = "command" | "panel" | "card" | "post" | "sheet";

/**
 * The Pass (modules/rewards): "open", a "tab" looked at, a "skin" put on, a
 * badge sheet shown to everyone ("show"), or a badge post sent ("posted").
 */
export interface PassBotEvent {
  kind: "pass";
  ts: Date;
  guildId?: string;
  userId?: string;
  event: "open" | "tab" | "skin" | "show" | "posted";
  /** "open": where from. "tab": which one. "skin": which one, "usual" for none. */
  source?: string;
}

export type BotEvent = CommandBotEvent | TrackBotEvent | GuildBotEvent | ErrorBotEvent | GameBotEvent | FeedbackBotEvent | PassBotEvent;

/** Flat document shape stored in the `botevents` collection (every union field optional). */
export interface IBotEventRecord {
  kind: BotEventKind;
  ts: Date;
  guildId?: string;
  userId?: string;
  command?: string;
  subcommand?: string;
  ok?: boolean;
  durationMs?: number;
  error?: string;
  refused?: string;
  waitedMs?: number;
  waitedFor?: string;
  ackMs?: number;
  ackSentMs?: number;
  autoAck?: boolean;
  query?: string;
  event?: string;
  title?: string;
  author?: string;
  url?: string;
  source?: string;
  trackDurationMs?: number;
  playedMs?: number;
  cutMs?: number;
  fetchMs?: number;
  fetchedBy?: string;
  fetchWhy?: string;
  heardBy?: number;
  requestedById?: string;
  reason?: string;
  name?: string;
  memberCount?: number;
  preset?: string;
  feature?: string;
  shownAt?: Date;
  stuck?: string;
  resends?: number;
  rejoins?: number;
  readyMs?: number;
  game?: string;
  rounds?: number;
  genre?: string;
  rating?: string;
  scope?: string;
  message?: string;
  stack?: string;
  track?: string;
}
