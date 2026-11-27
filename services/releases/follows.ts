import { DEFAULT_FILTERS, parseArtistRef, sanitizeFilters, type ArtistSummary, type ReleaseFilters, type ReleaseSummary } from "../../shared/releases";
import { ApiBackoff, type ReleaseSource } from "./api";
import type { FollowRecord, OwnerType, ReleaseRecord, ReleaseStore, TrackedArtistRecord } from "./types";

export type FollowOutcome =
  | { ok: true; status: "added" | "exists"; artist: ArtistSummary; latest: ReleaseSummary | null }
  | { ok: false; reason: "not_found" | "limit" | "invalid" | "unavailable" };

export interface Owner {
  type: OwnerType;
  id: string;
}

const DAY_MS = 24 * 3600_000;

/** Follow / unfollow / list, shared by /releases, /releasefeed and the panel button. */
export class FollowService {
  constructor(
    private readonly deps: {
      store: ReleaseStore;
      source: ReleaseSource;
      baseline?: (artistId: string) => Promise<TrackedArtistRecord | null>;
      now?: () => Date;
    }
  ) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /**
   * `ref` = artist id, spotify:artist: URI, open.spotify.com link, or a typed
   * name (someone pressing Enter before autocomplete answers): the exact
   * name match among the top results wins, else the top result.
   */
  async follow(owner: Owner, ref: string, by: string): Promise<FollowOutcome> {
    const { store, source, baseline } = this.deps;
    const text = ref.trim();
    if (!text) return { ok: false, reason: "invalid" };
    const artistId = parseArtistRef(text);

    let artist: ArtistSummary | null;
    try {
      if (artistId) {
        artist = await source.artist(artistId);
      } else {
        const found = await source.searchArtists(text, 5);
        artist = found.find((a) => a.name.toLowerCase() === text.toLowerCase()) ?? found[0] ?? null;
      }
    } catch (error) {
      if (error instanceof ApiBackoff) return { ok: false, reason: "unavailable" };
      throw error;
    }
    if (!artist) return { ok: false, reason: "not_found" };

    const status = await store.addFollow({
      ownerType: owner.type,
      ownerId: owner.id,
      artistId: artist.id,
      artistName: artist.name,
      artistImage: artist.image,
      filters: { ...DEFAULT_FILTERS },
      muted: false,
      createdBy: by
    });
    if (status === "limit") return { ok: false, reason: "limit" };

    let tracked = await store.ensureTracked(artist, this.now());
    if (!tracked.baselined && baseline) {
      try {
        tracked = (await baseline(artist.id)) ?? tracked;
      } catch (error) {
        // The watcher baselines it on its next pass; the follow itself stands.
        console.warn(`[Releases] Baseline of ${artist.name} failed:`, (error as Error)?.message ?? error);
      }
    }
    return { ok: true, status, artist, latest: tracked.latest };
  }

  async unfollow(owner: Owner, artistId: string): Promise<boolean> {
    const { store } = this.deps;
    // The watcher drops artists nobody follows on its next pass; removing the
    // tracking here could race with someone else following them right now.
    return store.removeFollow(owner.type, owner.id, artistId);
  }

  async list(owner: Owner): Promise<(FollowRecord & { latest: ReleaseSummary | null })[]> {
    const { store } = this.deps;
    const follows = await store.listFollows(owner.type, owner.id);
    const tracked = new Map((await store.getTrackedMany(follows.map((f) => f.artistId))).map((t) => [t.artistId, t]));
    return follows.map((f) => ({ ...f, latest: tracked.get(f.artistId)?.latest ?? null }));
  }

  async setFilters(owner: Owner, artistId: string, filters: ReleaseFilters): Promise<boolean> {
    return this.deps.store.updateFollow(owner.type, owner.id, artistId, { filters: sanitizeFilters(filters) });
  }

  async setMuted(owner: Owner, artistId: string, muted: boolean): Promise<boolean> {
    return this.deps.store.updateFollow(owner.type, owner.id, artistId, { muted });
  }

  /** Releases of the user's followed artists dated within `days` (detected ones plus each artist's latest). */
  async latestFeed(userId: string, days: number): Promise<ReleaseRecord[]> {
    const { store } = this.deps;
    const now = this.now();
    const since = now.getTime() - days * DAY_MS;
    const follows = await store.listFollows("user", userId);
    const ids = follows.map((f) => f.artistId);
    if (ids.length === 0) return [];
    const byId = new Map<string, ReleaseRecord>();
    for (const r of await store.recentReleasesFor(ids, new Date(since))) if (!byId.has(r.id)) byId.set(r.id, r);
    for (const t of await store.getTrackedMany(ids)) {
      if (!t.latest || byId.has(t.latest.id)) continue;
      byId.set(t.latest.id, {
        ...t.latest,
        artists: t.latest.artists.length ? t.latest.artists : [{ id: t.artistId, name: t.name }],
        kind: "release",
        artistIds: [t.artistId],
        variants: 0,
        detectedAt: t.lastCheckedAt ?? now
      });
    }
    const time = (r: ReleaseRecord) => (r.date ? Date.parse(r.date) : NaN);
    return [...byId.values()].filter((r) => Number.isFinite(time(r)) && time(r) >= since).sort((a, b) => time(b) - time(a));
  }
}
