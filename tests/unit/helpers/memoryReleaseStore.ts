import { LIMITS, type ArtistSummary, type DeliveryTarget, type ReleaseKind } from "../../../shared/releases";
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
} from "../../../services/releases/types";

const clone = <T>(value: T): T => structuredClone(value);

/** In-memory ReleaseStore with the same semantics as the Mongo one. */
export class MemoryReleaseStore implements ReleaseStore {
  follows: FollowRecord[] = [];
  tracked = new Map<string, TrackedArtistRecord>();
  releases: ReleaseRecord[] = [];
  deliveries: DeliveryRecord[] = [];
  prefs = new Map<string, PrefsRecord>();
  feeds = new Map<string, FeedRecord>();
  subs: PushSubRecord[] = [];
  private clock = 0;

  async addFollow(f: Omit<FollowRecord, "createdAt">): Promise<AddFollowResult> {
    if (this.follows.some((x) => x.ownerType === f.ownerType && x.ownerId === f.ownerId && x.artistId === f.artistId)) return "exists";
    const limit = f.ownerType === "user" ? LIMITS.personalFollows : LIMITS.serverArtists;
    if (this.follows.filter((x) => x.ownerType === f.ownerType && x.ownerId === f.ownerId).length >= limit) return "limit";
    this.follows.push({ ...clone(f), createdAt: new Date(++this.clock) });
    return "added";
  }

  async removeFollow(ownerType: OwnerType, ownerId: string, artistId: string): Promise<boolean> {
    const before = this.follows.length;
    this.follows = this.follows.filter((x) => !(x.ownerType === ownerType && x.ownerId === ownerId && x.artistId === artistId));
    return this.follows.length < before;
  }

  async listFollows(ownerType: OwnerType, ownerId: string): Promise<FollowRecord[]> {
    return clone(this.follows.filter((x) => x.ownerType === ownerType && x.ownerId === ownerId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()));
  }

  async updateFollow(ownerType: OwnerType, ownerId: string, artistId: string, patch: Partial<Pick<FollowRecord, "filters" | "muted">>): Promise<boolean> {
    const f = this.follows.find((x) => x.ownerType === ownerType && x.ownerId === ownerId && x.artistId === artistId);
    if (!f) return false;
    Object.assign(f, clone(patch));
    return true;
  }

  async followersOf(artistIds: string[]): Promise<FollowRecord[]> {
    return clone(this.follows.filter((x) => artistIds.includes(x.artistId)));
  }

  async countFollowers(artistId: string): Promise<number> {
    return this.follows.filter((x) => x.artistId === artistId).length;
  }

  async wantsFeatures(artistId: string): Promise<boolean> {
    return this.follows.some((x) => x.artistId === artistId && !x.muted && x.filters.features);
  }

  async ensureTracked(artist: ArtistSummary, now: Date): Promise<TrackedArtistRecord> {
    const existing = this.tracked.get(artist.id);
    if (existing) return clone(existing);
    const rec = newTracked(artist, now);
    this.tracked.set(artist.id, rec);
    return clone(rec);
  }

  async getTracked(artistId: string): Promise<TrackedArtistRecord | null> {
    const rec = this.tracked.get(artistId);
    return rec ? clone(rec) : null;
  }

  async getTrackedMany(artistIds: string[]): Promise<TrackedArtistRecord[]> {
    return artistIds.map((id) => this.tracked.get(id)).filter((r): r is TrackedArtistRecord => Boolean(r)).map(clone);
  }

  async claimDue(now: Date, limit: number): Promise<TrackedArtistRecord[]> {
    const due = [...this.tracked.values()]
      .filter((r) => r.nextCheckAt.getTime() <= now.getTime())
      .sort((a, b) => a.nextCheckAt.getTime() - b.nextCheckAt.getTime())
      .slice(0, Math.max(0, limit));
    for (const r of due) r.nextCheckAt = new Date(now.getTime() + LEASE_MS);
    return due.map(clone);
  }

  async saveTracked(rec: TrackedArtistRecord): Promise<void> {
    this.tracked.set(rec.artistId, clone(rec));
  }

  async removeTracked(artistId: string): Promise<void> {
    this.tracked.delete(artistId);
  }

  async countTracked(): Promise<number> {
    return this.tracked.size;
  }

  async insertRelease(r: Omit<ReleaseRecord, "detectedAt">, now: Date): Promise<boolean> {
    const existing = this.releases.find((x) => x.id === r.id && x.kind === r.kind);
    if (existing) {
      const added = r.artistIds.filter((id) => !existing.artistIds.includes(id));
      if (added.length) {
        existing.artistIds = [...existing.artistIds, ...added];
        existing.notified = false;
      }
      return false;
    }
    this.releases.push({ ...clone(r), notified: false, detectedAt: now });
    return true;
  }

  async pendingReleases(since: Date, limit: number): Promise<ReleaseRecord[]> {
    return clone(this.releases.filter((r) => !r.notified && r.detectedAt >= since).slice(0, limit));
  }

  async markNotified(releaseId: string, kind: ReleaseKind): Promise<void> {
    const r = this.releases.find((x) => x.id === releaseId && x.kind === kind);
    if (r) r.notified = true;
  }

  async untrackedFollows(limit: number): Promise<ArtistSummary[]> {
    const out: ArtistSummary[] = [];
    for (const f of this.follows) {
      if (this.tracked.has(f.artistId) || out.some((a) => a.id === f.artistId)) continue;
      out.push({ id: f.artistId, name: f.artistName, image: f.artistImage, verified: false });
      if (out.length >= limit) break;
    }
    return out;
  }

  async recentReleasesFor(artistIds: string[], since: Date): Promise<ReleaseRecord[]> {
    return clone(
      this.releases
        .filter((r) => r.detectedAt >= since && r.artistIds.some((id) => artistIds.includes(id)))
        .sort((a, b) => b.detectedAt.getTime() - a.detectedAt.getTime())
    );
  }

  async insertDelivery(d: Omit<DeliveryRecord, "createdAt">, now: Date): Promise<boolean> {
    if (this.deliveries.some((x) => x.releaseId === d.releaseId && x.kind === d.kind && x.target === d.target)) return false;
    this.deliveries.push({ ...clone(d), createdAt: now });
    return true;
  }

  async setDeliveryStatus(releaseId: string, kind: ReleaseKind, target: DeliveryTarget, status: DeliveryRecord["status"]): Promise<void> {
    const d = this.deliveries.find((x) => x.releaseId === releaseId && x.kind === kind && x.target === target);
    if (d) d.status = { ...d.status, ...clone(status) };
  }

  async inbox(userId: string, since: Date, limit: number): Promise<(DeliveryRecord & { release: ReleaseRecord | null })[]> {
    return clone(
      this.deliveries
        .filter((d) => d.target === `user:${userId}` && d.createdAt >= since)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, limit)
        .map((d) => ({
          ...d,
          release: this.releases.find((r) => r.id === d.releaseId && r.kind === d.kind) ?? this.releases.find((r) => r.id === d.releaseId) ?? null
        }))
    );
  }

  async getPrefs(userId: string): Promise<PrefsRecord> {
    return clone(this.prefs.get(userId) ?? defaultPrefs(userId));
  }

  async updatePrefs(userId: string, patch: Partial<Omit<PrefsRecord, "userId">>): Promise<PrefsRecord> {
    const next = { ...(this.prefs.get(userId) ?? defaultPrefs(userId)), ...clone(patch), userId };
    this.prefs.set(userId, next);
    return clone(next);
  }

  async getFeed(guildId: string): Promise<FeedRecord | null> {
    const feed = this.feeds.get(guildId);
    return feed ? clone(feed) : null;
  }

  async upsertFeed(guildId: string, patch: Partial<Omit<FeedRecord, "guildId">>): Promise<FeedRecord> {
    const next = { ...(this.feeds.get(guildId) ?? defaultFeed(guildId)), ...clone(patch), guildId };
    this.feeds.set(guildId, next);
    return clone(next);
  }

  async pushSubscriptions(userId: string): Promise<PushSubRecord[]> {
    return clone(this.subs.filter((s) => s.userId === userId));
  }

  async removePushSubscription(endpoint: string): Promise<void> {
    this.subs = this.subs.filter((s) => s.endpoint !== endpoint);
  }

  async markPushSuccess(endpoint: string): Promise<void> {
    const s = this.subs.find((x) => x.endpoint === endpoint);
    if (s) s.failures = 0;
  }
}
