/**
 * Mongo layout of release alerts, as plain schema definitions so the bot
 * (models/Releases.ts) and the dashboard (lib/models/Releases.ts) build
 * identical models with their own mongoose. `Object` = Mixed.
 */

export const RELEASE_JOB_TTL_SECONDS = 300;
export const RELEASE_TTL_SECONDS = 180 * 24 * 3600;
export const DELIVERY_TTL_SECONDS = 90 * 24 * 3600;

type IndexSpec = { fields: Record<string, 1 | -1>; options?: { unique?: boolean; expireAfterSeconds?: number } };

export interface ReleaseModelDef {
  model: string;
  collection: string;
  fields: Record<string, unknown>;
  indexes: IndexSpec[];
}

export const RELEASE_MODELS = {
  ArtistFollow: {
    model: "ArtistFollow",
    collection: "artistfollows",
    fields: {
      ownerType: { type: String, required: true, enum: ["user", "guild"] },
      ownerId: { type: String, required: true },
      artistId: { type: String, required: true },
      artistName: { type: String, default: "" },
      artistImage: { type: String, default: null },
      filters: { type: Object, default: null },
      muted: { type: Boolean, default: false },
      createdBy: { type: String, default: "" },
      createdAt: { type: Date, default: Date.now }
    },
    indexes: [
      { fields: { ownerType: 1, ownerId: 1, artistId: 1 }, options: { unique: true } },
      { fields: { artistId: 1 } }
    ]
  },
  TrackedArtist: {
    model: "TrackedArtist",
    collection: "trackedartists",
    fields: {
      artistId: { type: String, required: true },
      name: { type: String, default: "" },
      image: { type: String, default: null },
      counts: { type: Object, default: null },
      knownReleaseIds: { type: [String], default: [] },
      knownFeatureIds: { type: [String], default: [] },
      baselined: { type: Boolean, default: false },
      featuresBaselined: { type: Boolean, default: false },
      latest: { type: Object, default: null },
      lastCheckedAt: { type: Date, default: null },
      nextCheckAt: { type: Date, required: true },
      lastFullCheckAt: { type: Date, default: null },
      failures: { type: Number, default: 0 }
    },
    indexes: [{ fields: { artistId: 1 }, options: { unique: true } }, { fields: { nextCheckAt: 1 } }]
  },
  Release: {
    model: "Release",
    collection: "releases",
    fields: {
      id: { type: String, required: true },
      kind: { type: String, required: true, enum: ["release", "feature", "prerelease"] },
      name: { type: String, default: "" },
      type: { type: String, default: "ALBUM" },
      date: { type: String, default: null },
      precision: { type: String, default: null },
      cover: { type: Object, default: null },
      url: { type: String, default: "" },
      trackCount: { type: Number, default: null },
      artists: { type: [Object], default: [] },
      artistIds: { type: [String], default: [] },
      variants: { type: Number, default: 0 },
      notified: { type: Boolean, default: false },
      detectedAt: { type: Date, default: Date.now }
    },
    indexes: [
      { fields: { id: 1, kind: 1 }, options: { unique: true } },
      { fields: { notified: 1, detectedAt: 1 } },
      { fields: { artistIds: 1, detectedAt: -1 } },
      { fields: { detectedAt: 1 }, options: { expireAfterSeconds: RELEASE_TTL_SECONDS } }
    ]
  },
  ReleaseDelivery: {
    model: "ReleaseDelivery",
    collection: "releasedeliveries",
    fields: {
      releaseId: { type: String, required: true },
      kind: { type: String, required: true },
      target: { type: String, required: true },
      status: { type: Object, default: {} },
      createdAt: { type: Date, default: Date.now }
    },
    indexes: [
      { fields: { releaseId: 1, kind: 1, target: 1 }, options: { unique: true } },
      { fields: { target: 1, createdAt: -1 } },
      { fields: { createdAt: 1 }, options: { expireAfterSeconds: DELIVERY_TTL_SECONDS } }
    ]
  },
  ReleaseFeed: {
    model: "ReleaseFeed",
    collection: "releasefeeds",
    fields: {
      guildId: { type: String, required: true },
      channelId: { type: String, default: null },
      roleId: { type: String, default: null },
      enabled: { type: Boolean, default: false },
      configuredBy: { type: String, default: "" },
      lastError: { type: Object, default: null },
      lastPostAt: { type: Date, default: null }
    },
    indexes: [{ fields: { guildId: 1 }, options: { unique: true } }]
  },
  ReleasePrefs: {
    model: "ReleasePrefs",
    collection: "releaseprefs",
    fields: {
      userId: { type: String, required: true },
      dm: { type: Boolean, default: true },
      push: { type: Boolean, default: false },
      dmBlockedAt: { type: Date, default: null },
      digestThreshold: { type: Number, default: 4 },
      locale: { type: String, default: null }
    },
    indexes: [{ fields: { userId: 1 }, options: { unique: true } }]
  },
  PushSubscription: {
    model: "PushSubscription",
    collection: "pushsubscriptions",
    fields: {
      userId: { type: String, required: true },
      endpoint: { type: String, required: true },
      keys: { type: Object, required: true },
      userAgent: { type: String, default: null },
      failures: { type: Number, default: 0 },
      createdAt: { type: Date, default: Date.now },
      lastSuccessAt: { type: Date, default: null }
    },
    indexes: [{ fields: { endpoint: 1 }, options: { unique: true } }, { fields: { userId: 1 } }]
  },
  ReleaseJob: {
    model: "ReleaseJob",
    collection: "releasejobs",
    fields: {
      kind: { type: String, required: true, enum: ["feed_test", "push_test"] },
      guildId: { type: String, default: null },
      userId: { type: String, required: true },
      status: { type: String, default: "pending", enum: ["pending", "processing", "completed", "failed"] },
      result: { type: String, default: null },
      error: { type: String, default: null },
      createdAt: { type: Date, default: Date.now }
    },
    indexes: [
      { fields: { status: 1, createdAt: 1 } },
      { fields: { createdAt: 1 }, options: { expireAfterSeconds: RELEASE_JOB_TTL_SECONDS } }
    ]
  }
} satisfies Record<string, ReleaseModelDef>;

export type ReleaseModelName = keyof typeof RELEASE_MODELS;
