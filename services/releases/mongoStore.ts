import {
  ArtistFollowModel,
  PushSubscriptionModel,
  ReleaseDeliveryModel,
  ReleaseFeedModel,
  ReleaseModel,
  ReleasePrefsModel,
  TrackedArtistModel
} from "../../models/Releases";
import { DEFAULT_FILTERS, LIMITS, sanitizeFilters, type ArtistSummary, type DeliveryTarget, type ReleaseKind } from "../../shared/releases";
import {
  defaultFeed,
  defaultPrefs,
  LEASE_MS,
  newTracked,
  type AddFollowResult,
  type DeliveryRecord,
  type FeedRecord,
  type FollowRecord,
  type OwnerType,
  type PrefsRecord,
  type PushSubRecord,
  type ReleaseRecord,
  type ReleaseStore,
  type TrackedArtistRecord
} from "./types";

const isDuplicate = (error: unknown): boolean => (error as { code?: number })?.code === 11000;

function strip<T>(doc: any): T {
  if (!doc) return doc;
  const { _id, ...rest } = doc;
  return rest as T;
}

function toFollow(doc: any): FollowRecord {
  const f = strip<FollowRecord>(doc);
  return { ...f, artistImage: f.artistImage ?? null, filters: sanitizeFilters(f.filters ?? DEFAULT_FILTERS), muted: Boolean(f.muted) };
}

function toTracked(doc: any): TrackedArtistRecord {
  const t = strip<TrackedArtistRecord>(doc);
  return {
    ...t,
    image: t.image ?? null,
    counts: t.counts ?? null,
    knownReleaseIds: t.knownReleaseIds ?? [],
    knownFeatureIds: t.knownFeatureIds ?? [],
    baselined: Boolean(t.baselined),
    featuresBaselined: Boolean(t.featuresBaselined),
    latest: t.latest ?? null,
    lastCheckedAt: t.lastCheckedAt ?? null,
    lastFullCheckAt: t.lastFullCheckAt ?? null,
    failures: t.failures ?? 0
  };
}

export function createMongoReleaseStore(): ReleaseStore {
  return {
    async addFollow(f) {
      const limit = f.ownerType === "user" ? LIMITS.personalFollows : LIMITS.serverArtists;
      if (await ArtistFollowModel.exists({ ownerType: f.ownerType, ownerId: f.ownerId, artistId: f.artistId })) return "exists";
      if ((await ArtistFollowModel.countDocuments({ ownerType: f.ownerType, ownerId: f.ownerId })) >= limit) return "limit";
      try {
        await ArtistFollowModel.create({ ...f, createdAt: new Date() });
        return "added" as AddFollowResult;
      } catch (error) {
        if (isDuplicate(error)) return "exists";
        throw error;
      }
    },

    async removeFollow(ownerType, ownerId, artistId) {
      const res = await ArtistFollowModel.deleteOne({ ownerType, ownerId, artistId });
      return res.deletedCount > 0;
    },

    async listFollows(ownerType: OwnerType, ownerId: string) {
      const docs = await ArtistFollowModel.find({ ownerType, ownerId }).sort({ createdAt: -1 }).lean();
      return docs.map(toFollow);
    },

    async updateFollow(ownerType, ownerId, artistId, patch) {
      const set: Record<string, unknown> = {};
      if (patch.filters) set.filters = sanitizeFilters(patch.filters);
      if (typeof patch.muted === "boolean") set.muted = patch.muted;
      if (Object.keys(set).length === 0) return false;
      const res = await ArtistFollowModel.updateOne({ ownerType, ownerId, artistId }, { $set: set });
      return res.matchedCount > 0;
    },

    async followersOf(artistIds) {
      if (artistIds.length === 0) return [];
      return (await ArtistFollowModel.find({ artistId: { $in: artistIds } }).lean()).map(toFollow);
    },

    async countFollowers(artistId) {
      return ArtistFollowModel.countDocuments({ artistId });
    },

    async wantsFeatures(artistId) {
      return Boolean(await ArtistFollowModel.exists({ artistId, muted: { $ne: true }, "filters.features": true }));
    },

    async ensureTracked(artist: ArtistSummary, now: Date) {
      const fresh = newTracked(artist, now);
      const doc = await TrackedArtistModel.findOneAndUpdate(
        { artistId: artist.id },
        { $setOnInsert: fresh },
        { upsert: true, returnDocument: "after" }
      ).lean();
      return toTracked(doc);
    },

    async getTracked(artistId) {
      const doc = await TrackedArtistModel.findOne({ artistId }).lean();
      return doc ? toTracked(doc) : null;
    },

    async getTrackedMany(artistIds) {
      if (artistIds.length === 0) return [];
      return (await TrackedArtistModel.find({ artistId: { $in: artistIds } }).lean()).map(toTracked);
    },

    async claimDue(now, limit) {
      const out: TrackedArtistRecord[] = [];
      for (let i = 0; i < limit; i++) {
        const doc = await TrackedArtistModel.findOneAndUpdate(
          { nextCheckAt: { $lte: now } },
          { $set: { nextCheckAt: new Date(now.getTime() + LEASE_MS) } },
          { sort: { nextCheckAt: 1 }, returnDocument: "after" }
        ).lean();
        if (!doc) break;
        out.push(toTracked(doc));
      }
      return out;
    },

    async saveTracked(rec) {
      await TrackedArtistModel.updateOne({ artistId: rec.artistId }, { $set: rec }, { upsert: true });
    },

    async removeTracked(artistId) {
      await TrackedArtistModel.deleteOne({ artistId });
    },

    async countTracked() {
      return TrackedArtistModel.estimatedDocumentCount();
    },

    async insertRelease(r, now) {
      try {
        await ReleaseModel.create({ ...r, notified: false, detectedAt: now });
        return true;
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        // Only when this brings a new artist: merge it and put the release back in the outbox.
        await ReleaseModel.updateOne(
          { id: r.id, kind: r.kind, artistIds: { $not: { $all: r.artistIds } } },
          { $addToSet: { artistIds: { $each: r.artistIds } }, $set: { notified: false } }
        );
        return false;
      }
    },

    async pendingReleases(since, limit) {
      const docs = await ReleaseModel.find({ notified: false, detectedAt: { $gte: since } }).sort({ detectedAt: 1 }).limit(limit).lean();
      return docs.map((d) => strip<ReleaseRecord>(d));
    },

    async markNotified(releaseId, kind) {
      await ReleaseModel.updateOne({ id: releaseId, kind }, { $set: { notified: true } });
    },

    async untrackedFollows(limit) {
      const rows = await ArtistFollowModel.aggregate([
        { $group: { _id: "$artistId", name: { $first: "$artistName" }, image: { $first: "$artistImage" } } },
        { $lookup: { from: "trackedartists", localField: "_id", foreignField: "artistId", as: "tracked" } },
        { $match: { tracked: { $size: 0 } } },
        { $limit: limit }
      ]);
      return rows.map((r: any) => ({ id: r._id, name: r.name ?? "", image: r.image ?? null, verified: false }));
    },

    async recentReleasesFor(artistIds, since) {
      if (artistIds.length === 0) return [];
      const docs = await ReleaseModel.find({ artistIds: { $in: artistIds }, detectedAt: { $gte: since } }).sort({ detectedAt: -1 }).limit(200).lean();
      return docs.map((d) => strip<ReleaseRecord>(d));
    },

    async insertDelivery(d, now) {
      try {
        await ReleaseDeliveryModel.create({ ...d, createdAt: now });
        return true;
      } catch (error) {
        if (isDuplicate(error)) return false;
        throw error;
      }
    },

    async setDeliveryStatus(releaseId: string, kind: ReleaseKind, target: DeliveryTarget, status: DeliveryRecord["status"]) {
      const set: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(status)) if (value !== undefined) set[`status.${key}`] = value;
      if (Object.keys(set).length) await ReleaseDeliveryModel.updateOne({ releaseId, kind, target }, { $set: set });
    },

    async inbox(userId, since, limit) {
      const deliveries = (await ReleaseDeliveryModel.find({ target: `user:${userId}`, createdAt: { $gte: since } }).sort({ createdAt: -1 }).limit(limit).lean()).map(
        (d) => strip<DeliveryRecord>(d)
      );
      if (deliveries.length === 0) return [];
      const releases = (await ReleaseModel.find({ id: { $in: [...new Set(deliveries.map((d) => d.releaseId))] } }).lean()).map((r) => strip<ReleaseRecord>(r));
      return deliveries.map((d) => ({
        ...d,
        release: releases.find((r) => r.id === d.releaseId && r.kind === d.kind) ?? releases.find((r) => r.id === d.releaseId) ?? null
      }));
    },

    async getPrefs(userId) {
      const doc = await ReleasePrefsModel.findOne({ userId }).lean();
      return doc ? { ...defaultPrefs(userId), ...strip<PrefsRecord>(doc) } : defaultPrefs(userId);
    },

    async updatePrefs(userId, patch) {
      const doc = await ReleasePrefsModel.findOneAndUpdate(
        { userId },
        { $set: patch, $setOnInsert: { userId } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      ).lean();
      return { ...defaultPrefs(userId), ...strip<PrefsRecord>(doc) };
    },

    async getFeed(guildId) {
      const doc = await ReleaseFeedModel.findOne({ guildId }).lean();
      return doc ? { ...defaultFeed(guildId), ...strip<FeedRecord>(doc) } : null;
    },

    async upsertFeed(guildId, patch) {
      const doc = await ReleaseFeedModel.findOneAndUpdate(
        { guildId },
        { $set: patch, $setOnInsert: { guildId } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      ).lean();
      return { ...defaultFeed(guildId), ...strip<FeedRecord>(doc) };
    },

    async pushSubscriptions(userId) {
      return (await PushSubscriptionModel.find({ userId }).lean()).map((d) => {
        const s = strip<PushSubRecord & { createdAt?: Date; lastSuccessAt?: Date }>(d);
        return { userId: s.userId, endpoint: s.endpoint, keys: s.keys, userAgent: s.userAgent ?? null, failures: s.failures ?? 0 };
      });
    },

    async removePushSubscription(endpoint) {
      await PushSubscriptionModel.deleteOne({ endpoint });
    },

    async markPushSuccess(endpoint) {
      await PushSubscriptionModel.updateOne({ endpoint }, { $set: { failures: 0, lastSuccessAt: new Date() } });
    }
  };
}
