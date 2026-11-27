import "server-only";
import { auth } from "@/auth";
import { connectToDatabase } from "@/lib/mongodb";
import {
  ArtistFollowModel,
  PushSubscriptionModel,
  ReleaseDeliveryModel,
  ReleaseFeedModel,
  ReleaseJobModel,
  ReleaseModel,
  ReleasePrefsModel,
  TrackedArtistModel
} from "@/lib/models/Releases";
import {
  DEFAULT_FILTERS,
  INBOX_DAYS,
  LIMITS,
  MAX_PUSH_SUBSCRIPTIONS,
  parseArtistOverview,
  parseArtistRef,
  parseArtistSearch,
  RELEASES_API_BASE,
  sanitizeFilters,
  type ArtistSummary,
  type ReleaseFilters,
  type ReleaseSummary
} from "../../../shared/releases";

export type OwnerType = "user" | "guild";

export interface FollowView {
  artistId: string;
  artistName: string;
  artistImage: string | null;
  filters: ReleaseFilters;
  muted: boolean;
  createdAt: string;
  latest: ReleaseSummary | null;
}

export interface PrefsView {
  dm: boolean;
  push: boolean;
  dmBlockedAt: string | null;
  digestThreshold: number;
}

export interface FeedView {
  channelId: string | null;
  roleId: string | null;
  enabled: boolean;
  lastError: { code: string; at: string } | null;
  lastPostAt: string | null;
}

const UA = { "User-Agent": "Discord-Music-Bot/2.9.0" };

export async function sessionUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.discordId ?? null;
}

async function apiGet(path: string, params: Record<string, string>, revalidate: number): Promise<unknown | null> {
  const url = `${RELEASES_API_BASE}${path}?${new URLSearchParams(params)}`;
  try {
    const res = await fetch(url, { headers: UA, next: { revalidate }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function searchArtists(query: string): Promise<ArtistSummary[]> {
  return parseArtistSearch(await apiGet("/search", { q: query, type: "artists", limit: "10" }, 600));
}

export async function lookupArtist(ref: string): Promise<ArtistSummary | null> {
  const id = parseArtistRef(ref);
  if (!id) return null;
  return parseArtistOverview(await apiGet("/artist_overview", { id, slim: "1" }, 600));
}

/** Adds the follow and makes sure the bot's watcher tracks the artist (it baselines new ones within a minute). */
export async function followArtist(owner: { type: OwnerType; id: string }, artist: ArtistSummary, by: string, filters?: ReleaseFilters): Promise<"added" | "exists" | "limit"> {
  await connectToDatabase();
  const query = { ownerType: owner.type, ownerId: owner.id, artistId: artist.id };
  if (await ArtistFollowModel.exists(query)) {
    await ensureTracked(artist);
    return "exists";
  }
  const limit = owner.type === "user" ? LIMITS.personalFollows : LIMITS.serverArtists;
  if ((await ArtistFollowModel.countDocuments({ ownerType: owner.type, ownerId: owner.id })) >= limit) return "limit";
  try {
    await ArtistFollowModel.create({
      ...query,
      artistName: artist.name,
      artistImage: artist.image,
      filters: filters ? sanitizeFilters(filters) : { ...DEFAULT_FILTERS },
      muted: false,
      createdBy: by,
      createdAt: new Date()
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return "exists";
    throw error;
  }
  await ensureTracked(artist);
  return "added";
}

/** Make sure the bot's watcher tracks this artist (new ones are baselined within a minute). */
async function ensureTracked(artist: ArtistSummary): Promise<void> {
  const now = new Date();
  await TrackedArtistModel.updateOne(
    { artistId: artist.id },
    {
      $setOnInsert: {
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
      }
    },
    { upsert: true }
  );
}

export async function unfollowArtist(owner: { type: OwnerType; id: string }, artistId: string): Promise<boolean> {
  await connectToDatabase();
  // The bot's watcher drops artists nobody follows; deleting the tracking here
  // could race with someone else following them at the same moment.
  const res = await ArtistFollowModel.deleteOne({ ownerType: owner.type, ownerId: owner.id, artistId });
  return res.deletedCount > 0;
}

export async function listFollows(owner: { type: OwnerType; id: string }): Promise<FollowView[]> {
  await connectToDatabase();
  const follows = await ArtistFollowModel.find({ ownerType: owner.type, ownerId: owner.id }).sort({ createdAt: -1 }).lean<any[]>();
  const tracked = await TrackedArtistModel.find({ artistId: { $in: follows.map((f) => f.artistId) } }, { artistId: 1, latest: 1 }).lean<any[]>();
  const latest = new Map(tracked.map((t) => [t.artistId, t.latest ?? null]));
  return follows.map((f) => ({
    artistId: f.artistId,
    artistName: f.artistName,
    artistImage: f.artistImage ?? null,
    filters: sanitizeFilters(f.filters),
    muted: Boolean(f.muted),
    createdAt: new Date(f.createdAt).toISOString(),
    latest: latest.get(f.artistId) ?? null
  }));
}

export async function updateFollow(owner: { type: OwnerType; id: string }, artistId: string, patch: { filters?: ReleaseFilters; muted?: boolean }): Promise<boolean> {
  await connectToDatabase();
  const set: Record<string, unknown> = {};
  if (patch.filters) set.filters = sanitizeFilters(patch.filters);
  if (typeof patch.muted === "boolean") set.muted = patch.muted;
  if (!Object.keys(set).length) return false;
  const res = await ArtistFollowModel.updateOne({ ownerType: owner.type, ownerId: owner.id, artistId }, { $set: set });
  return res.matchedCount > 0;
}

function prefsView(doc: any): PrefsView {
  return {
    dm: doc?.dm ?? true,
    push: doc?.push ?? false,
    dmBlockedAt: doc?.dmBlockedAt ? new Date(doc.dmBlockedAt).toISOString() : null,
    digestThreshold: doc?.digestThreshold ?? 4
  };
}

export async function getPrefs(userId: string): Promise<PrefsView> {
  await connectToDatabase();
  return prefsView(await ReleasePrefsModel.findOne({ userId }).lean());
}

export async function updatePrefs(userId: string, patch: Partial<Pick<PrefsView, "dm" | "push" | "digestThreshold">>): Promise<PrefsView> {
  await connectToDatabase();
  const doc = await ReleasePrefsModel.findOneAndUpdate({ userId }, { $set: patch, $setOnInsert: { userId } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  return prefsView(doc);
}

export async function inbox(userId: string, limit: number) {
  await connectToDatabase();
  const since = new Date(Date.now() - INBOX_DAYS * 24 * 3600_000);
  const deliveries = await ReleaseDeliveryModel.find({ target: `user:${userId}`, createdAt: { $gte: since } }).sort({ createdAt: -1 }).limit(limit).lean<any[]>();
  const releases = await ReleaseModel.find({ id: { $in: [...new Set(deliveries.map((d) => d.releaseId))] } }).lean<any[]>();
  return deliveries
    .map((d) => {
      const r = releases.find((x) => x.id === d.releaseId && x.kind === d.kind) ?? releases.find((x) => x.id === d.releaseId);
      if (!r) return null;
      const { _id, ...release } = r;
      return { release, createdAt: new Date(d.createdAt).toISOString(), status: d.status ?? {} };
    })
    .filter(Boolean);
}

export async function savePushSubscription(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent: string | null): Promise<void> {
  await connectToDatabase();
  await PushSubscriptionModel.updateOne(
    { endpoint: sub.endpoint },
    { $set: { userId, keys: sub.keys, userAgent: userAgent?.slice(0, 300) ?? null, failures: 0 }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true }
  );
  // Keep the newest few browsers per user; older subscriptions are dropped.
  const extra = await PushSubscriptionModel.find({ userId }, { _id: 1 }).sort({ createdAt: -1 }).skip(MAX_PUSH_SUBSCRIPTIONS).lean<{ _id: unknown }[]>();
  if (extra.length) await PushSubscriptionModel.deleteMany({ _id: { $in: extra.map((x) => x._id) } });
  await updatePrefs(userId, { push: true });
}

/** Removes one of the user's subscriptions; push turns off when none remain. */
export async function deletePushSubscription(userId: string, endpoint: string): Promise<void> {
  await connectToDatabase();
  await PushSubscriptionModel.deleteOne({ endpoint, userId });
  if (!(await PushSubscriptionModel.exists({ userId }))) await updatePrefs(userId, { push: false });
}

export async function pushSubscriptionCount(userId: string): Promise<number> {
  await connectToDatabase();
  return PushSubscriptionModel.countDocuments({ userId });
}

export async function getFeed(guildId: string): Promise<FeedView | null> {
  await connectToDatabase();
  const doc = await ReleaseFeedModel.findOne({ guildId }).lean<any>();
  if (!doc) return null;
  return {
    channelId: doc.channelId ?? null,
    roleId: doc.roleId ?? null,
    enabled: Boolean(doc.enabled),
    lastError: doc.lastError ? { code: doc.lastError.code, at: new Date(doc.lastError.at).toISOString() } : null,
    lastPostAt: doc.lastPostAt ? new Date(doc.lastPostAt).toISOString() : null
  };
}

export async function updateFeed(guildId: string, patch: Partial<{ channelId: string | null; roleId: string | null; enabled: boolean }>, by: string): Promise<FeedView | null> {
  await connectToDatabase();
  const set: Record<string, unknown> = { ...patch, configuredBy: by };
  // A new channel starts clean: the old permission problem may not apply.
  if ("channelId" in patch) set.lastError = null;
  await ReleaseFeedModel.updateOne({ guildId }, { $set: set, $setOnInsert: { guildId } }, { upsert: true });
  return getFeed(guildId);
}

/** Ask the bot for a test send and wait for its answer (up to 10 s). */
export async function enqueueReleaseJob(kind: "feed_test" | "push_test", userId: string, guildId?: string): Promise<{ ok: boolean; result?: string; error?: string }> {
  await connectToDatabase();
  const job = await ReleaseJobModel.create({ kind, userId, guildId: guildId ?? null, status: "pending", createdAt: new Date() });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const doc = await ReleaseJobModel.findById(job._id).lean<any>();
    if (doc?.status === "completed") return { ok: true, result: doc.result ?? "" };
    if (doc?.status === "failed") return { ok: false, error: doc.error ?? "failed" };
  }
  return { ok: false, error: "timeout" };
}
