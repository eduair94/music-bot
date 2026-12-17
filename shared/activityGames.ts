/**
 * The contract between the bot's `games` module (modules/games: /game opens
 * the Activity, posts results, ranks players) and the Activity web app in the
 * dashboard (app/activity + api/activity: the games themselves). Neither side
 * imports the other; both read this file.
 *
 * Flow: /game [which] stores the picked game for (channel, member) in Redis
 * and answers with LAUNCH_ACTIVITY. The Activity reads that pick when the
 * member opens it. When a match ends the dashboard writes one result document
 * (activitygames), adds the scores (activitygamescores) and publishes the
 * result id on GAME_RESULTS_CHANNEL; the bot posts the results card in the
 * channel and marks the document posted (a sweep catches what it missed).
 */

export const GAME_IDS = ["quiz", "higherlower", "lyrics"] as const;
export type GameId = (typeof GAME_IDS)[number];

export function isGameId(value: unknown): value is GameId {
  return typeof value === "string" && (GAME_IDS as readonly string[]).includes(value);
}

/** Emoji per game, on the bot's cards and the Activity's lobby. */
export const GAME_EMOJI: Record<GameId, string> = { quiz: "🎧", higherlower: "📈", lyrics: "🎤" };

/** How long a /game pick waits for the member to open the Activity. */
export const LAUNCH_PICK_TTL_SECONDS = 300;

/** Redis key of the game a member picked with /game in a channel. */
export function launchPickKey(channelId: string, userId: string): string {
  return `activity:launch:${channelId}:${userId}`;
}

/** Redis pub/sub channel: `{ "id": "<matchId>" }` once a match's result is stored. */
export const GAME_RESULTS_CHANNEL = "bypass:games:results";

/** Results older than this are never posted (a stale card would confuse the channel). */
export const RESULT_POST_WINDOW_MS = 60 * 60 * 1000;

export type ResultPostState = "pending" | "posting" | "posted" | "skipped" | "failed";

export interface GameResultPlayer {
  userId: string;
  name: string;
  points: number;
  correct: number;
}

/** What a match was played on: a genre/decade (quiz, lyrics), a chart market (Higher or Lower), the quiz's question. */
export interface GameResultSetup {
  /** shared/previewPools.ts GenreKey. */
  genre?: string;
  /** Spotify chart market: ISO 3166-1 alpha-2 (lowercase) or "global". */
  market?: string;
  ask?: QuizAsk;
}

/** What the quiz asks for: the song's title, its artist, or both in turns. */
export const QUIZ_ASKS = ["song", "artist", "mixed"] as const;
export type QuizAsk = (typeof QUIZ_ASKS)[number];

/** One finished match (collection activitygames). */
export interface GameResult {
  matchId: string;
  instanceId: string;
  /** Null for an Activity in a DM or group DM. */
  guildId: string | null;
  channelId: string;
  game: GameId;
  /** The match's settings, rendered in each side's language. */
  setup: GameResultSetup;
  rounds: number;
  /** Best first. */
  players: GameResultPlayer[];
  finishedAt: Date;
  post: { state: ResultPostState; messageId?: string | null; error?: string | null; at?: Date | null };
}

/** UTC calendar month, "YYYY-MM", like the /guess ranking. */
export function scorePeriods(now: Date): string[] {
  return [`${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`, "all"];
}

type IndexSpec = { fields: Record<string, 1 | -1>; options?: { unique?: boolean; expireAfterSeconds?: number } };

/**
 * Mongo layout as plain schema definitions (like shared/releaseModels.ts), so
 * the bot and the dashboard build identical models with their own mongoose.
 * `Object` = Mixed.
 */
export const ACTIVITY_GAME_MODELS = {
  ActivityGame: {
    model: "ActivityGame",
    collection: "activitygames",
    fields: {
      matchId: { type: String, required: true },
      instanceId: { type: String, required: true },
      guildId: { type: String, default: null },
      channelId: { type: String, required: true },
      game: { type: String, required: true },
      setup: { type: Object, default: () => ({}) },
      rounds: { type: Number, default: 0 },
      players: { type: [Object], default: [] },
      finishedAt: { type: Date, required: true },
      post: { type: Object, default: () => ({ state: "pending" }) }
    },
    indexes: [
      { fields: { matchId: 1 }, options: { unique: true } },
      { fields: { "post.state": 1, finishedAt: -1 } },
      // A year of history is plenty; the points live on in activitygamescores.
      { fields: { finishedAt: 1 }, options: { expireAfterSeconds: 365 * 24 * 3600 } }
    ] as IndexSpec[]
  },
  ActivityGameScore: {
    model: "ActivityGameScore",
    collection: "activitygamescores",
    fields: {
      guildId: { type: String, required: true },
      userId: { type: String, required: true },
      /** "YYYY-MM" or "all". */
      period: { type: String, required: true },
      points: { type: Number, default: 0 },
      correct: { type: Number, default: 0 },
      games: { type: Number, default: 0 },
      wins: { type: Number, default: 0 },
      updatedAt: { type: Date, default: Date.now }
    },
    indexes: [
      { fields: { guildId: 1, period: 1, userId: 1 }, options: { unique: true } },
      { fields: { guildId: 1, period: 1, points: -1, correct: -1 } }
    ] as IndexSpec[]
  }
} as const;

export type ActivityGameModelName = keyof typeof ACTIVITY_GAME_MODELS;
