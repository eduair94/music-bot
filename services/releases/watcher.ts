import {
  backoffMs,
  cadenceMs,
  countsChanged,
  FULL_CHECK_MS,
  groupVariants,
  isFresh,
  LIMITS,
  mergeKnown,
  newReleases,
  type ReleaseKind,
  type ReleaseSummary
} from "../../shared/releases";
import { ApiBackoff, FreshBudget, type ReleaseSource } from "./api";
import type { ReleaseRecord, ReleaseStore, TrackedArtistRecord } from "./types";

export interface DetectedRelease {
  release: ReleaseSummary;
  kind: ReleaseKind;
  /** The followed artist whose check found it. */
  artistId: string;
  /** Same-day versions folded into `release`. */
  variants: ReleaseSummary[];
}

export interface ReleaseSink {
  notify(detected: DetectedRelease[]): Promise<unknown>;
}

export interface WatcherDeps {
  store: ReleaseStore;
  source: ReleaseSource;
  sink: ReleaseSink;
  freshPerMin: number;
  now?: () => Date;
  random?: () => number;
}

const CONCURRENCY = 2;
const MAX_CLAIM = 10;
const LIST_LIMIT = 10;
const NO_TOKEN_RETRY_MS = 60_000;
const PRE_PREFIX = "pre:";

/** The stored form of a detection; the notifier rebuilds it the same way. */
export function releaseRecordFor(detected: DetectedRelease): Omit<ReleaseRecord, "detectedAt"> {
  // The followed artist first: cards put the first ids on their Follow/Mute buttons.
  const artistIds = [...new Set([detected.artistId, ...detected.release.artists.map((a) => a.id)])];
  return { ...detected.release, kind: detected.kind, artistIds, variants: detected.variants.length };
}

function newestDated(releases: ReleaseSummary[]): ReleaseSummary | null {
  let best: ReleaseSummary | null = null;
  let bestTime = -Infinity;
  for (const release of releases) {
    const time = release.date ? Date.parse(release.date) : NaN;
    if (Number.isFinite(time) && time > bestTime) {
      best = release;
      bestTime = time;
    }
  }
  return best;
}

/**
 * Polls followed artists for new releases (primary bot only). Each check is
 * one fresh, tiny count call; the release lists are fetched only when the
 * counts move or once a day.
 */
export class ReleaseWatcher {
  pausedUntil = 0;
  private readonly budget: FreshBudget;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly deps: WatcherDeps) {
    this.budget = new FreshBudget(deps.freshPerMin, () => this.now().getTime());
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private nextCheck(now: Date, cadence: number): Date {
    const jitter = 0.9 + 0.2 * (this.deps.random ?? Math.random)();
    return new Date(now.getTime() + Math.round(cadence * jitter));
  }

  start(intervalMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<DetectedRelease[]> {
    if (this.running) return [];
    this.running = true;
    try {
      const now = this.now();
      if (now.getTime() < this.pausedUntil) return [];
      const { store, freshPerMin } = this.deps;
      const cadence = cadenceMs(await store.countTracked(), freshPerMin);
      const limit = Math.min(this.budget.available(), MAX_CLAIM);
      if (limit <= 0) return [];
      const due = await store.claimDue(now, limit);

      const detected: DetectedRelease[] = [];
      let next = 0;
      const worker = async () => {
        while (next < due.length && now.getTime() >= this.pausedUntil) {
          const rec = due[next++];
          detected.push(...(await this.process(rec, now, cadence)));
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      await this.hand(detected);
      return detected;
    } catch (error) {
      console.error("[Releases] Watcher tick failed:", (error as Error)?.message ?? error);
      return [];
    } finally {
      this.running = false;
    }
  }

  /** Fill in what already exists for an artist, without alerts. */
  async baseline(artistId: string): Promise<TrackedArtistRecord | null> {
    const rec = await this.deps.store.getTracked(artistId);
    if (!rec) return null;
    if (rec.baselined) return rec;
    const now = this.now();
    this.budget.tryTake(); // user-triggered: never refused, but it counts
    await this.runBaseline(rec, now, cadenceMs(await this.deps.store.countTracked(), this.deps.freshPerMin));
    return this.deps.store.getTracked(artistId);
  }

  /** Check one artist right away (debug / selftest); ignores the budget. */
  async checkNow(artistId: string): Promise<DetectedRelease[]> {
    const rec = await this.deps.store.getTracked(artistId);
    if (!rec) return [];
    const now = this.now();
    const cadence = cadenceMs(await this.deps.store.countTracked(), this.deps.freshPerMin);
    if (!rec.baselined) {
      await this.runBaseline(rec, now, cadence);
      return [];
    }
    const detected = await this.check({ ...rec, lastFullCheckAt: null }, now, cadence);
    await this.hand(detected);
    return detected;
  }

  private async hand(detected: DetectedRelease[]): Promise<void> {
    if (detected.length === 0) return;
    try {
      await this.deps.sink.notify(detected);
    } catch (error) {
      console.error("[Releases] Notifier failed:", (error as Error)?.message ?? error);
    }
  }

  private async process(rec: TrackedArtistRecord, now: Date, cadence: number): Promise<DetectedRelease[]> {
    const { store } = this.deps;
    try {
      if ((await store.countFollowers(rec.artistId)) === 0) {
        await store.removeTracked(rec.artistId);
        return [];
      }
      if (!this.budget.tryTake()) {
        await store.saveTracked({ ...rec, nextCheckAt: new Date(now.getTime() + NO_TOKEN_RETRY_MS) });
        return [];
      }
      if (!rec.baselined) {
        await this.runBaseline(rec, now, cadence);
        return [];
      }
      return await this.check(rec, now, cadence);
    } catch (error) {
      if (error instanceof ApiBackoff) {
        this.pausedUntil = Math.max(this.pausedUntil, now.getTime() + error.retryAfterMs);
        await store.saveTracked({ ...rec, nextCheckAt: new Date(now.getTime() + error.retryAfterMs) }).catch(() => {});
      } else {
        const failures = rec.failures + 1;
        console.warn(`[Releases] Check of ${rec.name} (${rec.artistId}) failed:`, (error as Error)?.message ?? error);
        await store.saveTracked({ ...rec, failures, nextCheckAt: new Date(now.getTime() + backoffMs(failures)) }).catch(() => {});
      }
      return [];
    }
  }

  /** Albums + singles, newest first, with the artist filled in where the list omits it. */
  private async fetchLists(rec: TrackedArtistRecord): Promise<ReleaseSummary[]> {
    const { source } = this.deps;
    const [albums, singles] = await Promise.all([
      source.latest(rec.artistId, "albums", LIST_LIMIT),
      source.latest(rec.artistId, "singles", LIST_LIMIT)
    ]);
    return [...albums, ...singles].map((release) =>
      release.artists.length ? release : { ...release, artists: [{ id: rec.artistId, name: rec.name }] }
    );
  }

  /** Releases the artist appears on; dates filled for unseen ids only when `dateUnseen`. */
  private async fetchFeatures(rec: TrackedArtistRecord, dateUnseen: boolean): Promise<{ ids: string[]; unseen: ReleaseSummary[] }> {
    const { source } = this.deps;
    const all = await source.appearsOn(rec.artistId);
    const known = new Set(rec.knownFeatureIds);
    const unseen = all.filter((release) => !known.has(release.id));
    if (!dateUnseen || unseen.length === 0) return { ids: all.map((r) => r.id), unseen: [] };
    const dates = await source.albumDates(unseen.map((r) => r.id));
    const dated = unseen.map((release) => {
      const d = dates.get(release.id);
      const withDate = d ? { ...release, date: d.date, precision: d.precision, type: d.type, trackCount: d.trackCount ?? release.trackCount } : release;
      // Name the followed artist next to the release's own artists.
      return withDate.artists.some((a) => a.id === rec.artistId)
        ? withDate
        : { ...withDate, artists: [...withDate.artists, { id: rec.artistId, name: rec.name }] };
    });
    return { ids: all.map((r) => r.id), unseen: dated };
  }

  private async runBaseline(rec: TrackedArtistRecord, now: Date, cadence: number): Promise<void> {
    const { source, store } = this.deps;
    const counts = await source.counts(rec.artistId);
    // No counts = the API had nothing for this artist right now; baselining on
    // empty lists would alert their existing releases later.
    if (!counts) throw new Error("no discography counts");
    const lists = await this.fetchLists(rec);
    const pre = await source.preRelease(rec.artistId);
    let knownFeatureIds = rec.knownFeatureIds;
    let featuresBaselined = rec.featuresBaselined;
    if (await store.wantsFeatures(rec.artistId)) {
      const { ids } = await this.fetchFeatures(rec, false);
      knownFeatureIds = mergeKnown(knownFeatureIds, ids, LIMITS.knownFeatureIds);
      featuresBaselined = true;
    }
    const ids = lists.map((r) => r.id);
    if (pre) ids.unshift(PRE_PREFIX + pre.id);
    await store.saveTracked({
      ...rec,
      counts: counts ?? rec.counts,
      knownReleaseIds: mergeKnown(rec.knownReleaseIds, ids, LIMITS.knownReleaseIds),
      knownFeatureIds,
      featuresBaselined,
      baselined: true,
      latest: newestDated(lists) ?? rec.latest,
      lastCheckedAt: now,
      lastFullCheckAt: now,
      failures: 0,
      nextCheckAt: this.nextCheck(now, cadence)
    });
  }

  private async check(rec: TrackedArtistRecord, now: Date, cadence: number): Promise<DetectedRelease[]> {
    const { source, store } = this.deps;
    const counts = await source.counts(rec.artistId);
    const fullDue = !rec.lastFullCheckAt || now.getTime() - rec.lastFullCheckAt.getTime() >= FULL_CHECK_MS;
    const changed = counts ? countsChanged(rec.counts, counts) : false;
    if (!changed && !fullDue) {
      await store.saveTracked({ ...rec, counts: counts ?? rec.counts, lastCheckedAt: now, failures: 0, nextCheckAt: this.nextCheck(now, cadence) });
      return [];
    }

    const found: { release: ReleaseSummary; kind: ReleaseKind }[] = [];
    const lists = await this.fetchLists(rec);
    for (const release of newReleases(rec.knownReleaseIds, lists, now)) found.push({ release, kind: "release" });
    const knownIds = lists.map((r) => r.id);

    if (fullDue) {
      const pre = await source.preRelease(rec.artistId);
      if (pre && !rec.knownReleaseIds.includes(PRE_PREFIX + pre.id) && !rec.knownReleaseIds.includes(pre.id)) {
        knownIds.unshift(PRE_PREFIX + pre.id);
        if (pre.date && Date.parse(pre.date) > now.getTime()) {
          found.push({ release: pre.artists.length ? pre : { ...pre, artists: [{ id: rec.artistId, name: rec.name }] }, kind: "prerelease" });
        }
      }
    }

    let knownFeatureIds = rec.knownFeatureIds;
    let featuresBaselined = rec.featuresBaselined;
    if (await store.wantsFeatures(rec.artistId)) {
      const { ids, unseen } = await this.fetchFeatures(rec, featuresBaselined);
      if (featuresBaselined) {
        for (const release of unseen.filter((r) => isFresh(r, now))) found.push({ release, kind: "feature" });
      }
      knownFeatureIds = mergeKnown(knownFeatureIds, ids, LIMITS.knownFeatureIds);
      featuresBaselined = true;
    }

    await store.saveTracked({
      ...rec,
      counts: counts ?? rec.counts,
      knownReleaseIds: mergeKnown(rec.knownReleaseIds, knownIds, LIMITS.knownReleaseIds),
      knownFeatureIds,
      featuresBaselined,
      latest: newestDated(lists) ?? rec.latest,
      lastCheckedAt: now,
      lastFullCheckAt: fullDue ? now : rec.lastFullCheckAt,
      failures: 0,
      nextCheckAt: this.nextCheck(now, cadence)
    });

    const detected: DetectedRelease[] = [];
    for (const kind of ["release", "feature", "prerelease"] as const) {
      for (const group of groupVariants(found.filter((f) => f.kind === kind).map((f) => f.release))) {
        const detection: DetectedRelease = { release: group.primary, kind, artistId: rec.artistId, variants: group.variants };
        // A collab is found once per followed artist: the first check stores it,
        // later ones add their artist to it and still reach their own followers
        // (the notifier's delivery gate keeps it to one alert per person).
        await store.insertRelease(releaseRecordFor(detection), now);
        detected.push(detection);
      }
    }
    return detected;
  }
}
