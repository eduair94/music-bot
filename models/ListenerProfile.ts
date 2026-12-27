import { type Model, model, models, Schema } from "mongoose";
import type { ArtistMinutes } from "../services/levels/logic";

/**
 * Listener levels: one row per person, kept for good (play history expires
 * after 30 days, levels must not). services/levels/tracker.ts writes it every
 * listening minute; /user profile reads it. Rules in services/levels/logic.ts.
 */
export interface IListenerProfile {
  userId: string;
  username: string;
  xp: number;
  /** UTC day the two daily counters belong to. */
  day: string;
  listenXpToday: number;
  requestXpToday: number;
  streak: number;
  bestStreak: number;
  lastListenDay: string | null;
  /** Minutes listened in total. */
  minutes: number;
  /** Songs heard (a new song while the person was in the channel). */
  songs: number;
  /** Songs the person requested that started. */
  requests: number;
  /** Most listened artists, biggest first (logic.MAX_ARTISTS). */
  artists: ArtistMinutes[];
  /** When the personal poster was last made, and at which level. */
  posterAt: Date | null;
  posterLevel: number;
  /** Member of the official server since; null when not (services/hq/crew.ts keeps it). */
  crewSince?: Date | null;
  /** Optimistic-concurrency counter: every write bumps it. */
  rev: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const artistSchema = new Schema<ArtistMinutes>(
  { key: { type: String, required: true }, name: { type: String, required: true }, minutes: { type: Number, default: 0 } },
  { _id: false }
);

const listenerProfileSchema = new Schema<IListenerProfile>(
  {
    userId: { type: String, required: true, unique: true },
    username: { type: String, default: "" },
    xp: { type: Number, default: 0 },
    day: { type: String, default: "" },
    listenXpToday: { type: Number, default: 0 },
    requestXpToday: { type: Number, default: 0 },
    streak: { type: Number, default: 0 },
    bestStreak: { type: Number, default: 0 },
    lastListenDay: { type: String, default: null },
    minutes: { type: Number, default: 0 },
    songs: { type: Number, default: 0 },
    requests: { type: Number, default: 0 },
    artists: { type: [artistSchema], default: [] },
    posterAt: { type: Date, default: null },
    posterLevel: { type: Number, default: 0 },
    crewSince: { type: Date, default: null },
    rev: { type: Number, default: 0 }
  },
  { timestamps: true, collection: "listenerprofiles", versionKey: false }
);

listenerProfileSchema.index({ xp: -1 });

export const ListenerProfile: Model<IListenerProfile> =
  (models.ListenerProfile as Model<IListenerProfile> | undefined) ??
  model<IListenerProfile>("ListenerProfile", listenerProfileSchema);

/**
 * XP earned in one server, for /user leaderboard. Only ever `$inc`ed, so two
 * bots writing at once never lose points.
 */
export interface IListenerGuildXp {
  guildId: string;
  userId: string;
  xp: number;
  minutes: number;
  updatedAt?: Date;
}

const listenerGuildXpSchema = new Schema<IListenerGuildXp>(
  {
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    xp: { type: Number, default: 0 },
    minutes: { type: Number, default: 0 }
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: "listenerguildxp", versionKey: false }
);

listenerGuildXpSchema.index({ guildId: 1, userId: 1 }, { unique: true });
listenerGuildXpSchema.index({ guildId: 1, xp: -1 });

export const ListenerGuildXp: Model<IListenerGuildXp> =
  (models.ListenerGuildXp as Model<IListenerGuildXp> | undefined) ??
  model<IListenerGuildXp>("ListenerGuildXp", listenerGuildXpSchema);

/** The personal poster's bytes, apart from the profile so profile reads stay small. */
export interface IListenerPoster {
  userId: string;
  image: Buffer;
  mime: string;
  genre: string;
  level: number;
  createdAt?: Date;
}

const listenerPosterSchema = new Schema<IListenerPoster>(
  {
    userId: { type: String, required: true, unique: true },
    image: { type: Buffer, required: true },
    mime: { type: String, default: "image/jpeg" },
    genre: { type: String, default: "mixed" },
    level: { type: Number, default: 0 },
    // Plain field, not a timestamp: a re-made poster sets it again.
    createdAt: { type: Date, default: Date.now }
  },
  { timestamps: false, collection: "listenerposters", versionKey: false }
);

export const ListenerPoster: Model<IListenerPoster> =
  (models.ListenerPoster as Model<IListenerPoster> | undefined) ??
  model<IListenerPoster>("ListenerPoster", listenerPosterSchema);

/** Artist -> genre bucket, sorted once by Claude and kept (services/levels/genres.ts). */
export interface IArtistGenre {
  key: string;
  name: string;
  genre: string | null;
  updatedAt?: Date;
}

const artistGenreSchema = new Schema<IArtistGenre>(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, default: "" },
    genre: { type: String, default: null }
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: "artistgenres", versionKey: false }
);

export const ArtistGenre: Model<IArtistGenre> =
  (models.ArtistGenre as Model<IArtistGenre> | undefined) ?? model<IArtistGenre>("ArtistGenre", artistGenreSchema);
