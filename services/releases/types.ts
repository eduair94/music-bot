import type {
  ArtistSummary,
  DeliveryTarget,
  DiscographyCounts,
  FeedErrorCode,
  ReleaseFilters,
  ReleaseKind,
  ReleaseSummary
} from "../../shared/releases";

export type OwnerType = "user" | "guild";

export interface FollowRecord {
  ownerType: OwnerType;
  /** User id for personal follows, guild id for a server feed. */
  ownerId: string;
  artistId: string;
  artistName: string;
  artistImage: string | null;
  filters: ReleaseFilters;
  muted: boolean;
  createdBy: string;
  createdAt: Date;
}

export interface TrackedArtistRecord {
  artistId: string;
  name: string;
  image: string | null;
  counts: DiscographyCounts | null;
  /** Newest first, capped (LIMITS.knownReleaseIds). Pre-releases are stored as `pre:<id>`. */
  knownReleaseIds: string[];
  knownFeatureIds: string[];
  /** False until the first check stored what already exists (no alerts before that). */
  baselined: boolean;
  /** Same for features, which are only fetched once a follower wants them. */
  featuresBaselined: boolean;
  latest: ReleaseSummary | null;
  lastCheckedAt: Date | null;
  nextCheckAt: Date;
  lastFullCheckAt: Date | null;
  failures: number;
}

export interface ReleaseRecord extends ReleaseSummary {
  kind: ReleaseKind;
  artistIds: string[];
  /** Same-day versions folded into this one (clean/explicit/deluxe). */
  variants: number;
  /** False until the notifier confirmed its alerts (the watcher's outbox). */
  notified?: boolean;
  detectedAt: Date;
}

export type ChannelStatus = "sent" | "failed" | "blocked";

export interface DeliveryRecord {
  releaseId: string;
  kind: ReleaseKind;
  target: DeliveryTarget;
  status: { dm?: ChannelStatus; push?: number; channel?: ChannelStatus | FeedErrorCode };
  createdAt: Date;
}

export interface FeedRecord {
  guildId: string;
  channelId: string | null;
  roleId: string | null;
  enabled: boolean;
  configuredBy: string;
  lastError: { code: FeedErrorCode; at: Date } | null;
  lastPostAt: Date | null;
}

export interface PrefsRecord {
  userId: string;
  dm: boolean;
  push: boolean;
  dmBlockedAt: Date | null;
  digestThreshold: number;
  /** Discord locale seen on the user's last interaction (DMs have none). */
  locale: string | null;
}

export interface PushSubRecord {
  userId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent: string | null;
  failures: number;
}

export type AddFollowResult = "added" | "exists" | "limit";

/** Persistence for release alerts: Mongo in production, memory in tests. */
export interface ReleaseStore {
  addFollow(f: Omit<FollowRecord, "createdAt">): Promise<AddFollowResult>;
  removeFollow(ownerType: OwnerType, ownerId: string, artistId: string): Promise<boolean>;
  /** Newest first. */
  listFollows(ownerType: OwnerType, ownerId: string): Promise<FollowRecord[]>;
  updateFollow(ownerType: OwnerType, ownerId: string, artistId: string, patch: Partial<Pick<FollowRecord, "filters" | "muted">>): Promise<boolean>;
  followersOf(artistIds: string[]): Promise<FollowRecord[]>;
  countFollowers(artistId: string): Promise<number>;
  /** Any unmuted follow of this artist with `filters.features`. */
  wantsFeatures(artistId: string): Promise<boolean>;

  /** Upsert; a new record is unbaselined and due now. */
  ensureTracked(artist: ArtistSummary, now: Date): Promise<TrackedArtistRecord>;
  getTracked(artistId: string): Promise<TrackedArtistRecord | null>;
  getTrackedMany(artistIds: string[]): Promise<TrackedArtistRecord[]>;
  /** Due records (nextCheckAt <= now), at most `limit`; each is leased for 5 minutes. */
  claimDue(now: Date, limit: number): Promise<TrackedArtistRecord[]>;
  saveTracked(rec: TrackedArtistRecord): Promise<void>;
  removeTracked(artistId: string): Promise<void>;
  countTracked(): Promise<number>;

  /** False when (id, kind) already exists; a new artist id is merged in and puts it back in the outbox. */
  insertRelease(r: Omit<ReleaseRecord, "detectedAt">, now: Date): Promise<boolean>;
  /** Outbox: releases detected since `since` whose alerts weren't confirmed. */
  pendingReleases(since: Date, limit: number): Promise<ReleaseRecord[]>;
  markNotified(releaseId: string, kind: ReleaseKind): Promise<void>;
  /** Followed artists with no tracking record (self-heal after races). */
  untrackedFollows(limit: number): Promise<ArtistSummary[]>;
  recentReleasesFor(artistIds: string[], since: Date): Promise<ReleaseRecord[]>;
  /** False when (releaseId, kind, target) already exists: the dedupe gate. */
  insertDelivery(d: Omit<DeliveryRecord, "createdAt">, now: Date): Promise<boolean>;
  setDeliveryStatus(releaseId: string, kind: ReleaseKind, target: DeliveryTarget, status: DeliveryRecord["status"]): Promise<void>;
  inbox(userId: string, since: Date, limit: number): Promise<(DeliveryRecord & { release: ReleaseRecord | null })[]>;

  /** Defaults when absent (not persisted). */
  getPrefs(userId: string): Promise<PrefsRecord>;
  updatePrefs(userId: string, patch: Partial<Omit<PrefsRecord, "userId">>): Promise<PrefsRecord>;
  getFeed(guildId: string): Promise<FeedRecord | null>;
  upsertFeed(guildId: string, patch: Partial<Omit<FeedRecord, "guildId">>): Promise<FeedRecord>;
  pushSubscriptions(userId: string): Promise<PushSubRecord[]>;
  removePushSubscription(endpoint: string): Promise<void>;
  markPushSuccess(endpoint: string): Promise<void>;
}

export const LEASE_MS = 5 * 60_000;

export function defaultPrefs(userId: string): PrefsRecord {
  return { userId, dm: true, push: false, dmBlockedAt: null, digestThreshold: 4, locale: null };
}

export function defaultFeed(guildId: string): FeedRecord {
  return { guildId, channelId: null, roleId: null, enabled: false, configuredBy: "", lastError: null, lastPostAt: null };
}

export function newTracked(artist: ArtistSummary, now: Date): TrackedArtistRecord {
  return {
    artistId: artist.id,
    name: artist.name,
    image: artist.image,
    counts: null,
    knownReleaseIds: [],
    knownFeatureIds: [],
    baselined: false,
    featuresBaselined: false,
    latest: null,
    lastCheckedAt: null,
    nextCheckAt: now,
    lastFullCheckAt: null,
    failures: 0
  };
}
