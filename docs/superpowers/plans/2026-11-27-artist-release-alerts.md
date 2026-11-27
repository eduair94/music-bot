# Artist Release Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users follow Spotify artists (personally or as a server feed) and get DM, channel and browser-push alerts when new music lands, managed from `/releases`, `/releasefeed` and the dashboard.

**Architecture:** Pure parsing/diff rules live in `shared/releases.ts` (imported by bot and dashboard). The primary bot runs a `ReleaseWatcher` that polls the trustpilot Spotify API under a fresh-call budget, stores state through a `ReleaseStore` interface (Mongo implementation + in-memory test double), and hands detected releases to a `ReleaseNotifier` that dedupes per recipient and delivers through a `ReleaseTransport` (Discord DM/channel + web push). The dashboard edits the same Mongo collections and asks the bot for test sends through a `ReleaseJob` collection.

**Tech Stack:** TypeScript, discord.js v14 (Components V2), mongoose 8, axios, `web-push` (new, bot only), Next.js 15 app router, vitest 2.

**Spec:** `docs/superpowers/specs/2026-11-27-artist-release-alerts-design.md`

**Worktree:** `C:/Users/airau/Desktop/My Proyects/music-bot-wt-releases`, branch `feat/release-alerts` (node_modules for root and `dashboard/` are junctions to the main checkout — do not `npm install` into them except Task 6's `web-push`, which must be installed in the **main checkout** `C:/Users/airau/Desktop/My Proyects/music-bot` so the junction sees it, and added to this worktree's `package.json`/`package-lock.json` by copying the two files' diff). Run every command below from the worktree root unless a `cd dashboard` is shown.

## Global Constraints

- API base: `https://trustpilot.digitalshopuy.com/spotify-data`, keyless, `User-Agent: Discord-Music-Bot/2.9.0`, timeout 10 s.
- Watcher calls use `cache=false`; budget `RELEASES_FRESH_CALLS_PER_MIN` default **6**; kill switch `RELEASES_ENABLED` (anything but `"0"` = on).
- Cadence per artist = `max(30 min, trackedArtists / budgetPerMin minutes)` ± 10 % jitter; full check every 24 h; backoff `min(6 h, 2^failures × 5 min)`; API 429/503 pause the whole watcher for `Retry-After` (default 5 min).
- New = id not known **and** dated within **21** days (`NEW_RELEASE_WINDOW_DAYS`), future dates count as new; undated = not new.
- Limits: **100** personal follows per user, **50** artists per server feed; `knownReleaseIds` cap 300, `knownFeatureIds` cap 100; inbox 90 days; `Release` TTL 180 days; `ReleaseJob` TTL 5 min.
- Default filters `{albums: true, singles: true, compilations: false, features: false}`; prefs default `{dm: true, push: false, digestThreshold: 4}`; channel digest threshold 4.
- Watcher, notifier and job poller run **only** when `isPrimary` (`utils/instance.ts`).
- Every bot string is a key in `locales/en.json` (a missing key corrupts the i18n catalog); other locales are filled in Task 13 with `node scripts/translateLocales.mjs`.
- Role pings only through `allowedMentions: { roles: [roleId] }`; every other message uses `allowedMentions: { parse: [] }`.
- Dashboard pages follow `DESIGN.md` (fest world: `components/fest/ui.tsx` primitives, stock/ink palette); writes to a guild feed need `requireGroup(access, "settings")`; mutating routes check `isSameOrigin` (`@/lib/admin/guards`).
- Commits: Conventional Commits, end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Collab between two followed artists, or an artist followed both personally and by a server the user is in** → each target (user / channel) gets exactly one alert. Pinned in Task 5 (`notifies a collab once per target`).
2. **Watcher restarts mid-delivery or two ticks overlap** → no duplicate alert, because `insertDelivery` is the gate and `claimDue` leases. Pinned in Task 5 (`second notify of the same release sends nothing`) and Task 3 (`claimDue leases claimed artists`).
3. **Follow from the dashboard (no baseline yet) of an artist with a release last week** → no alert for that existing release. Pinned in Task 4 (`baseline marks existing releases known without notifying`).
4. **User pastes an `open.spotify.com/intl-es/artist/<id>?si=…` link or `spotify:artist:<id>` into follow** → follows that artist. Pinned in Task 1 (`parseArtistRef` cases).
5. **Server feed channel deleted or bot loses Send Messages** → no crash, `ReleaseFeed.lastError` set, shown in `/releasefeed list` and the dashboard; next success clears it. Pinned in Task 5 (`records feed error and clears it on success`).

---

### Task 1: Shared release rules (`shared/releases.ts`)

**Files:**
- Create: `shared/releases.ts`
- Create: `tests/fixtures/releases/search-artists.json`, `discography-overview.json`, `artist-singles.json`, `artist-albums.json`, `artist-appears-on.json`, `albums-batch.json` (trimmed real responses: keep ≤3 items each)
- Test: `tests/unit/releases.test.ts`

**Interfaces — Produces** (all exported from `shared/releases.ts`, no imports from bot or dashboard code):
```ts
export type ReleaseType = "ALBUM" | "SINGLE" | "EP" | "COMPILATION";
export type ReleasePrecision = "DAY" | "MONTH" | "YEAR";
export type ReleaseKind = "release" | "feature" | "prerelease";
export interface ArtistSummary { id: string; name: string; image: string | null; verified: boolean }
export interface ReleaseCover { small: string | null; medium: string | null; large: string | null }
export interface ReleaseSummary {
  id: string; name: string; type: ReleaseType; date: string | null /* ISO */; precision: ReleasePrecision | null;
  cover: ReleaseCover; url: string /* https://open.spotify.com/album/<id> */; trackCount: number | null;
  artists: { id: string; name: string }[];
}
export interface DiscographyCounts { albums: number; singles: number; compilations: number }
export interface ReleaseFilters { albums: boolean; singles: boolean; compilations: boolean; features: boolean }
export type FeedErrorCode = "missing_access" | "missing_send" | "missing_embed" | "channel_gone" | "bot_not_in_guild";
export type DeliveryTarget = `user:${string}` | `channel:${string}`;
export const RELEASES_API_BASE: string;
export const DEFAULT_FILTERS: ReleaseFilters;
export const LIMITS: { personalFollows: 100; serverArtists: 50; knownReleaseIds: 300; knownFeatureIds: 100 };
export const NEW_RELEASE_WINDOW_DAYS = 21;
export const BASE_CADENCE_MS: number;      // 30 min
export const FULL_CHECK_MS: number;        // 24 h
export const MAX_BACKOFF_MS: number;       // 6 h
export const INBOX_DAYS = 90;
export const DEFAULT_DIGEST_THRESHOLD = 4;
export function isSpotifyId(id: string): boolean;                       // /^[0-9A-Za-z]{22}$/
export function parseArtistRef(input: string): string | null;
export function parseArtistSearch(payload: unknown): ArtistSummary[];
export function parseDiscographyCounts(payload: unknown): DiscographyCounts | null;
export function parseReleaseList(payload: unknown): ReleaseSummary[];  // /artist_albums and /artist_singles
export function parseAppearsOn(payload: unknown): ReleaseSummary[];    // date/precision null, type "ALBUM" unless given
export function parseAlbumDates(payload: unknown): Map<string, { date: string | null; precision: ReleasePrecision | null; type: ReleaseType; trackCount: number | null }>;
export function parsePreRelease(overviewPayload: unknown): ReleaseSummary | null; // best effort, null when absent/unparseable
export function countsChanged(prev: DiscographyCounts | null | undefined, next: DiscographyCounts): boolean;
export function isFresh(release: ReleaseSummary, now: Date): boolean;
export function newReleases(known: readonly string[], fetched: readonly ReleaseSummary[], now: Date): ReleaseSummary[];
export function filterAllows(filters: ReleaseFilters, release: ReleaseSummary, kind: ReleaseKind): boolean;
export function variantKey(release: ReleaseSummary): string;
export function groupVariants(releases: readonly ReleaseSummary[]): { primary: ReleaseSummary; variants: ReleaseSummary[] }[];
export function mergeKnown(known: readonly string[], ids: readonly string[], cap: number): string[];
export function cadenceMs(trackedArtists: number, freshPerMin: number): number;
export function backoffMs(failures: number): number;
export function sanitizeFilters(input: unknown): ReleaseFilters;  // unknown keys dropped, non-booleans → default
```

- [ ] **Step 1: Save fixtures** from the live API (trim arrays to ≤3 items, keep exact field shapes):
```bash
B=https://trustpilot.digitalshopuy.com/spotify-data; A=4q3ewBCX7sLwd24euuV69X; F=tests/fixtures/releases
mkdir -p $F
curl -s "$B/search?q=bad%20bunny&type=artists&limit=3" > $F/search-artists.json
curl -s "$B/artist_discography_overview?id=$A" > $F/discography-overview.json
curl -s "$B/artist_singles?id=$A&limit=3" > $F/artist-singles.json
curl -s "$B/artist_albums?id=$A&limit=3" > $F/artist-albums.json
curl -s "$B/artist_appears_on?id=$A" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);j.data.artist.relatedContent.appearsOn.items=j.data.artist.relatedContent.appearsOn.items.slice(0,3);console.log(JSON.stringify(j))})" > $F/artist-appears-on.json
curl -s "$B/albums?ids=6Zk9W9Ab3CnhttW5nBOUnY,0aX0UXrHG2ceYIxTQcqJdA" > $F/albums-batch.json
```
Note the shapes: singles = `data.artistUnion.discography.singles.items[].releases.items[0]`; albums = `data.artist.discography.albums.items[].releases.items[0]`; parse both roots for both lists.

- [ ] **Step 2: Write the failing tests** in `tests/unit/releases.test.ts`:
```ts
describe("parseArtistRef", () => {
  it.each([
    ["4q3ewBCX7sLwd24euuV69X", "4q3ewBCX7sLwd24euuV69X"],
    ["spotify:artist:4q3ewBCX7sLwd24euuV69X", "4q3ewBCX7sLwd24euuV69X"],
    ["https://open.spotify.com/artist/4q3ewBCX7sLwd24euuV69X?si=abc", "4q3ewBCX7sLwd24euuV69X"],
    ["https://open.spotify.com/intl-es/artist/4q3ewBCX7sLwd24euuV69X", "4q3ewBCX7sLwd24euuV69X"],
    ["https://open.spotify.com/album/4q3ewBCX7sLwd24euuV69X", null],
    ["bad bunny", null],
  ])("%s → %s", (input, id) => expect(parseArtistRef(input)).toBe(id));
});
it("parses artist search", () => {
  const [first] = parseArtistSearch(fixture("search-artists.json"));
  expect(first).toMatchObject({ id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny", verified: true });
  expect(first.image).toMatch(/^https:\/\/i\.scdn\.co\//);
});
it("parses discography counts", () => expect(parseDiscographyCounts(fixture("discography-overview.json"))).toEqual({ albums: expect.any(Number), singles: expect.any(Number), compilations: expect.any(Number) }));
it("parses singles and albums from both payload roots", () => {
  const singles = parseReleaseList(fixture("artist-singles.json"));
  expect(singles[0]).toMatchObject({ type: "SINGLE", precision: "DAY", url: expect.stringMatching(/^https:\/\/open\.spotify\.com\/album\/[0-9A-Za-z]{22}$/) });
  expect(singles[0].cover.large).toMatch(/^https:/);
  expect(parseReleaseList(fixture("artist-albums.json"))[0].type).toBe("ALBUM");
});
it("parses appears-on without dates and album dates batch", () => {
  const feats = parseAppearsOn(fixture("artist-appears-on.json"));
  expect(feats[0].date).toBeNull();
  expect(feats[0].artists[0].name).toBeTruthy();
  expect(parseAlbumDates(fixture("albums-batch.json")).get("6Zk9W9Ab3CnhttW5nBOUnY")).toEqual({ date: "2023-08-25", precision: "DAY", type: "ALBUM", trackCount: 12 });
});
describe("newReleases", () => {
  const now = new Date("2026-11-27T12:00:00Z");
  const rel = (id: string, date: string | null, precision: ReleasePrecision | null = "DAY") => ({ ...base, id, date, precision });
  it("returns unseen releases dated within 21 days", () => expect(newReleases([], [rel("a".repeat(22), "2026-11-20T00:00:00Z")], now)).toHaveLength(1));
  it("ignores known ids", () => expect(newReleases(["a".repeat(22)], [rel("a".repeat(22), "2026-11-20T00:00:00Z")], now)).toHaveLength(0));
  it("ignores unseen but old releases (catalog re-sort)", () => expect(newReleases([], [rel("b".repeat(22), "2026-10-01T00:00:00Z")], now)).toHaveLength(0));
  it("counts future-dated releases as new", () => expect(newReleases([], [rel("c".repeat(22), "2026-12-05T00:00:00Z")], now)).toHaveLength(1));
  it("treats YEAR precision in the current year as new and undated as not new", () => {
    expect(newReleases([], [rel("d".repeat(22), "2026-01-01T00:00:00Z", "YEAR")], now)).toHaveLength(1);
    expect(newReleases([], [rel("e".repeat(22), null, null)], now)).toHaveLength(0);
  });
});
it("filterAllows maps types and features", () => {
  expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "EP" }, "release")).toBe(true);
  expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "COMPILATION" }, "release")).toBe(false);
  expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "SINGLE" }, "feature")).toBe(false);
  expect(filterAllows({ ...DEFAULT_FILTERS, features: true }, { ...base, type: "SINGLE" }, "feature")).toBe(true);
  expect(filterAllows(DEFAULT_FILTERS, { ...base, type: "ALBUM" }, "prerelease")).toBe(true);
});
it("groups clean/explicit/deluxe variants of one artist and date", () => {
  const g = groupVariants([{ ...base, id: "1".repeat(22), name: "Song" }, { ...base, id: "2".repeat(22), name: "Song (Explicit)" }, { ...base, id: "3".repeat(22), name: "Other" }]);
  expect(g).toHaveLength(2);
  expect(g[0].variants.map((v) => v.id)).toEqual(["2".repeat(22)]);
});
it("mergeKnown keeps newest first, unique, capped", () => expect(mergeKnown(["a", "b"], ["c", "a"], 3)).toEqual(["c", "a", "b"]));
it("cadence stretches with follows", () => {
  expect(cadenceMs(100, 6)).toBe(30 * 60_000);
  expect(cadenceMs(500, 6)).toBeCloseTo((500 / 6) * 60_000, -3);
});
it("backoff doubles and caps at 6 h", () => {
  expect(backoffMs(1)).toBe(10 * 60_000);
  expect(backoffMs(20)).toBe(6 * 3600_000);
});
it("sanitizeFilters drops junk", () => expect(sanitizeFilters({ albums: false, evil: true, singles: "yes" })).toEqual({ ...DEFAULT_FILTERS, albums: false }));
```
(`base` = a valid `ReleaseSummary` literal; `fixture(name)` reads `tests/fixtures/releases/<name>`.)

- [ ] **Step 3: Run to verify failure** — `npx vitest run tests/unit/releases.test.ts` → FAIL (module not found).

- [ ] **Step 4: Implement `shared/releases.ts`.** Parsers never throw: non-matching input → `[]`/`null`. `variantKey` = `artists[0].id + "|" + date.slice(0,10) + "|" + name` lowercased with `/\s*[\(\[\-–]\s*(explicit|clean|deluxe( edition| version)?|super deluxe)\s*[\)\]]?\s*$/i` removed and whitespace collapsed. `isFresh`: DAY → `date >= now − 21 d` (future ok); MONTH → first-of-month ≥ `now − 21 d − 31 d`; YEAR → same UTC year as `now`; null → false. Jitter is NOT in `cadenceMs` (watcher adds it).

- [ ] **Step 5: Run to verify pass** — `npx vitest run tests/unit/releases.test.ts` → PASS. Also `npx tsc --noEmit -p .` → no new errors.

- [ ] **Step 6: Commit** — also commit the spec and this plan:
```bash
git add shared/releases.ts tests/unit/releases.test.ts tests/fixtures/releases docs/superpowers
git commit -m "feat(releases): shared release parsing and new-release rules"
```

---

### Task 2: API client with fresh-call budget (`services/releases/api.ts`)

**Files:**
- Create: `services/releases/api.ts`
- Test: `tests/unit/releasesApi.test.ts`

**Interfaces:**
- Consumes: Task 1 parsers and types.
- Produces:
```ts
export class ApiBackoff extends Error { constructor(public readonly retryAfterMs: number) }
export interface AlbumDate { date: string | null; precision: ReleasePrecision | null; type: ReleaseType; trackCount: number | null }
export interface ReleaseSource {
  searchArtists(query: string, limit?: number): Promise<ArtistSummary[]>;      // cached 10 min per lowercased query, no cache=false
  artist(artistId: string): Promise<ArtistSummary | null>;                      // /artist_overview?id=&slim=1, cached
  counts(artistId: string): Promise<DiscographyCounts | null>;                  // fresh
  latest(artistId: string, list: "albums" | "singles", limit: number): Promise<ReleaseSummary[]>; // fresh
  appearsOn(artistId: string): Promise<ReleaseSummary[]>;                       // fresh
  albumDates(ids: string[]): Promise<Map<string, AlbumDate>>;                   // /albums?ids= (≤50 per call), cached
  preRelease(artistId: string): Promise<ReleaseSummary | null>;                 // /artist_overview?id=&slim=1&cache=false
}
export type HttpGet = (path: string, params: Record<string, string | number>, timeoutMs: number) => Promise<{ status: number; data: unknown; headers: Record<string, string | undefined> }>;
export function createReleaseSource(get?: HttpGet): ReleaseSource;  // default get = axios instance on RELEASES_API_BASE, validateStatus: () => true
export class FreshBudget { constructor(perMinute: number, now?: () => number); tryTake(): boolean; available(): number }
```

- [ ] **Step 1: Write failing tests**:
```ts
it("adds cache=false on fresh calls only", async () => {
  const calls: any[] = []; const src = createReleaseSource(async (path, params) => { calls.push({ path, params }); return { status: 200, data: fixture("discography-overview.json"), headers: {} }; });
  await src.counts(A); await src.searchArtists("x");
  expect(calls[0]).toMatchObject({ path: "/artist_discography_overview", params: { id: A, cache: "false" } });
  expect(calls[1].params.cache).toBeUndefined();
});
it("caches artist search for 10 minutes", async () => { /* two searchArtists("Bad Bunny") / ("bad bunny") → get called once */ });
it("throws ApiBackoff with Retry-After on 429 and 503", async () => {
  const src = createReleaseSource(async () => ({ status: 503, data: {}, headers: { "retry-after": "7" } }));
  await expect(src.counts(A)).rejects.toMatchObject({ retryAfterMs: 7000 });
});
it("defaults Retry-After to 5 minutes", async () => { /* 429 without header → retryAfterMs 300000 */ });
it("returns null/[] on 404 and other 4xx", async () => { /* 404 → counts null, latest [] */ });
it("splits albumDates into chunks of 50", async () => { /* 120 ids → 3 calls */ });
it("FreshBudget refills per minute and caps at perMinute", () => {
  let t = 0; const b = new FreshBudget(6, () => t);
  expect(Array.from({ length: 8 }, () => b.tryTake()).filter(Boolean)).toHaveLength(6);
  t = 10_000; expect(b.tryTake()).toBe(true);   // 10 s refills one token at 6/min
  expect(b.tryTake()).toBe(false);
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/releasesApi.test.ts` → FAIL.
- [ ] **Step 3: Implement** `services/releases/api.ts` (token bucket refills continuously at `perMinute/60000` tokens per ms). Network errors (axios throws) → rethrow as `ApiBackoff(60_000)`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(releases): Spotify release API client with fresh-call budget`.

---

### Task 3: Store contract, Mongo models and in-memory double

**Files:**
- Create: `models/Releases.ts` (8 mongoose models in one file: `ArtistFollow`, `TrackedArtist`, `Release`, `ReleaseDelivery`, `ReleaseFeed`, `ReleasePrefs`, `PushSubscription`, `ReleaseJob`)
- Create: `services/releases/types.ts`, `services/releases/mongoStore.ts`
- Create: `tests/unit/helpers/memoryReleaseStore.ts`
- Test: `tests/unit/releaseStore.test.ts` (runs the contract against the memory store)

**Interfaces — Produces** (`services/releases/types.ts`):
```ts
export type OwnerType = "user" | "guild";
export interface FollowRecord { ownerType: OwnerType; ownerId: string; artistId: string; artistName: string; artistImage: string | null; filters: ReleaseFilters; muted: boolean; createdBy: string; createdAt: Date }
export interface TrackedArtistRecord { artistId: string; name: string; image: string | null; counts: DiscographyCounts | null; knownReleaseIds: string[]; knownFeatureIds: string[]; baselined: boolean; latest: ReleaseSummary | null; lastCheckedAt: Date | null; nextCheckAt: Date; lastFullCheckAt: Date | null; failures: number }
export interface ReleaseRecord extends ReleaseSummary { kind: ReleaseKind; artistIds: string[]; variants: number; detectedAt: Date }
export type ChannelStatus = "sent" | "failed" | "blocked";
export interface DeliveryRecord { releaseId: string; kind: ReleaseKind; target: DeliveryTarget; status: { dm?: ChannelStatus; push?: number; channel?: ChannelStatus | FeedErrorCode }; createdAt: Date }
export interface FeedRecord { guildId: string; channelId: string | null; roleId: string | null; enabled: boolean; configuredBy: string; lastError: { code: FeedErrorCode; at: Date } | null; lastPostAt: Date | null }
export interface PrefsRecord { userId: string; dm: boolean; push: boolean; dmBlockedAt: Date | null; digestThreshold: number; locale: string | null }
export interface PushSubRecord { userId: string; endpoint: string; keys: { p256dh: string; auth: string }; userAgent: string | null; failures: number }
export type AddFollowResult = "added" | "exists" | "limit";
export interface ReleaseStore {
  addFollow(f: Omit<FollowRecord, "createdAt">): Promise<AddFollowResult>;   // limit: 100 user / 50 guild (LIMITS)
  removeFollow(ownerType: OwnerType, ownerId: string, artistId: string): Promise<boolean>;
  listFollows(ownerType: OwnerType, ownerId: string): Promise<FollowRecord[]>;   // newest first
  updateFollow(ownerType: OwnerType, ownerId: string, artistId: string, patch: Partial<Pick<FollowRecord, "filters" | "muted">>): Promise<boolean>;
  followersOf(artistIds: string[]): Promise<FollowRecord[]>;
  countFollowers(artistId: string): Promise<number>;
  wantsFeatures(artistId: string): Promise<boolean>;                             // any unmuted follow with filters.features
  ensureTracked(artist: ArtistSummary, now: Date): Promise<TrackedArtistRecord>;  // upsert; new → baselined false, nextCheckAt now
  getTracked(artistId: string): Promise<TrackedArtistRecord | null>;
  getTrackedMany(artistIds: string[]): Promise<TrackedArtistRecord[]>;
  claimDue(now: Date, limit: number): Promise<TrackedArtistRecord[]>;            // atomically sets nextCheckAt = now + 5 min (lease)
  saveTracked(rec: TrackedArtistRecord): Promise<void>;
  removeTracked(artistId: string): Promise<void>;
  countTracked(): Promise<number>;
  insertRelease(r: Omit<ReleaseRecord, "detectedAt">, now: Date): Promise<boolean>;  // false on duplicate (id, kind)
  recentReleasesFor(artistIds: string[], since: Date): Promise<ReleaseRecord[]>;
  insertDelivery(d: Omit<DeliveryRecord, "createdAt">, now: Date): Promise<boolean>; // false on duplicate (id, kind, target)
  setDeliveryStatus(releaseId: string, kind: ReleaseKind, target: DeliveryTarget, status: DeliveryRecord["status"]): Promise<void>;
  inbox(userId: string, since: Date, limit: number): Promise<(DeliveryRecord & { release: ReleaseRecord | null })[]>;
  getPrefs(userId: string): Promise<PrefsRecord>;                                 // defaults when absent (not persisted)
  updatePrefs(userId: string, patch: Partial<Omit<PrefsRecord, "userId">>): Promise<PrefsRecord>;
  getFeed(guildId: string): Promise<FeedRecord | null>;
  upsertFeed(guildId: string, patch: Partial<Omit<FeedRecord, "guildId">>): Promise<FeedRecord>;
  pushSubscriptions(userId: string): Promise<PushSubRecord[]>;
  removePushSubscription(endpoint: string): Promise<void>;
  markPushSuccess(endpoint: string): Promise<void>;
}
```
`tests/unit/helpers/memoryReleaseStore.ts` exports `class MemoryReleaseStore implements ReleaseStore` (plain arrays/maps, same semantics) — used by Tasks 4, 5, 7, 8.

Mongo collection names and indexes (`models/Releases.ts`): `artistfollows` unique `{ownerType, ownerId, artistId}` + `{artistId: 1}`; `trackedartists` unique `{artistId}` + `{nextCheckAt: 1}`; `releases` unique `{id: 1, kind: 1}` + `{artistIds: 1, detectedAt: -1}` + TTL `detectedAt` 180 d; `releasedeliveries` unique `{releaseId, kind, target}` + `{target: 1, createdAt: -1}` + TTL `createdAt` 90 d; `releasefeeds` unique `{guildId}`; `releaseprefs` unique `{userId}`; `pushsubscriptions` unique `{endpoint}` + `{userId: 1}`; `releasejobs` `{status: 1, createdAt: 1}` + TTL `createdAt` 300 s. `ReleaseJob` fields: `{kind: "feed_test" | "push_test", guildId?: string, userId: string, status: "pending"|"processing"|"completed"|"failed", result?: string, error?: string, createdAt}`.

- [ ] **Step 1: Write failing contract tests** against `new MemoryReleaseStore()`:
  - `addFollow returns added, then exists for the same owner+artist`
  - `addFollow returns limit at 100 user follows and 50 guild follows`
  - `ensureTracked creates an unbaselined record due now and keeps an existing one unchanged`
  - `claimDue returns only due records, at most limit, and leases them for 5 minutes` (a second `claimDue(now)` returns `[]`)
  - `insertRelease and insertDelivery return false on duplicates`
  - `getPrefs returns defaults {dm: true, push: false, digestThreshold: 4, dmBlockedAt: null}`
  - `wantsFeatures ignores muted follows`
- [ ] **Step 2: Run** `npx vitest run tests/unit/releaseStore.test.ts` → FAIL.
- [ ] **Step 3: Implement** `services/releases/types.ts`, the memory store, `models/Releases.ts`, and `services/releases/mongoStore.ts` (`export function createMongoReleaseStore(): ReleaseStore`). Duplicate key = mongo error code 11000 → `false`. `claimDue` = loop of `findOneAndUpdate({nextCheckAt: {$lte: now}}, {$set: {nextCheckAt: now+5min}}, {sort: {nextCheckAt: 1}, new: true})` up to `limit`. `addFollow` limit check = `countDocuments` before insert.
- [ ] **Step 4: Run** → PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `feat(releases): release store contract, Mongo models, memory double`.

---

### Task 4: Release watcher (`services/releases/watcher.ts`)

**Files:**
- Create: `services/releases/watcher.ts`
- Create: `tests/unit/helpers/fakeReleaseSource.ts` (`class FakeReleaseSource implements ReleaseSource` with settable `countsById`, `latestById: {albums, singles}`, `appearsOnById`, `datesById`, `preReleaseById`, `failNext?: Error`, and a `calls: string[]` log)
- Test: `tests/unit/releaseWatcher.test.ts`

**Interfaces:**
- Consumes: Task 1 rules, Task 2 `ReleaseSource`/`ApiBackoff`/`FreshBudget`, Task 3 `ReleaseStore`.
- Produces:
```ts
export interface DetectedRelease { release: ReleaseSummary; kind: ReleaseKind; artistId: string; variants: ReleaseSummary[] }
export interface ReleaseSink { notify(detected: DetectedRelease[]): Promise<unknown> }
export interface WatcherDeps { store: ReleaseStore; source: ReleaseSource; sink: ReleaseSink; freshPerMin: number; now?: () => Date; random?: () => number }
export class ReleaseWatcher {
  constructor(deps: WatcherDeps);
  start(intervalMs?: number): void;        // default 60_000; unref'd timer; no overlapping ticks
  stop(): void;
  tick(): Promise<DetectedRelease[]>;      // returns what it handed to the sink
  baseline(artistId: string): Promise<TrackedArtistRecord | null>;   // used by follow flows
  checkNow(artistId: string): Promise<DetectedRelease[]>;            // debug/selftest; ignores budget
  readonly pausedUntil: number;
}
```

Tick algorithm: if `now < pausedUntil` → `[]`. `cadence = cadenceMs(countTracked, freshPerMin)`. `claimDue(now, min(budget.available(), 10))`. Per record (concurrency 2): `countFollowers == 0` → `removeTracked`, skip; take a budget token (none left → `saveTracked` with `nextCheckAt = now + 60 s`, skip); `!baselined` → baseline; else check. Check: `counts()`; unchanged && `lastFullCheckAt` within 24 h → reschedule. Otherwise `latest(albums,10)` + `latest(singles,10)` (+ when `wantsFeatures`: `appearsOn` → unseen ids → `albumDates` → fill date/precision/type/trackCount). `fresh = newReleases(known, fetched)`; features use `knownFeatureIds` and kind `feature`. Daily full check also calls `preRelease` → kind `prerelease` if unseen in `knownReleaseIds` under key `pre:<id>`. Merge known ids (`mergeKnown`, caps from `LIMITS`), set `counts`, `latest` (newest dated release), `lastCheckedAt`, `lastFullCheckAt`, `failures = 0`, `nextCheckAt = now + cadence × (0.9 + 0.2 × random())`. Group with `groupVariants` per artist; for each group `store.insertRelease({...primary, kind, artistIds: unique(primary.artists ids ∪ artistId), variants: variants.length})` and keep only inserted ones. Baseline = same fetch path, merge known, `baselined = true`, no detections. Errors: `ApiBackoff` → `pausedUntil = now + retryAfterMs`, record `nextCheckAt = now + retryAfterMs`; other errors → `failures++`, `nextCheckAt = now + backoffMs(failures)`. Never throws out of `tick`.

- [ ] **Step 1: Write failing tests** (memory store + fake source, `now` fixed `2026-11-27T12:00:00Z`, `freshPerMin` 60):
  - `baseline marks existing releases known without notifying` — new tracked artist with a single dated 2026-11-20 → `tick()` returns `[]`, record `baselined`, id in `knownReleaseIds`.
  - `unchanged counts skip the detail fetch` — `calls` has no `latest:` entry.
  - `count change surfaces a fresh single once` — second `tick()` after advancing past `nextCheckAt` with the same data returns `[]`.
  - `old unseen release after a count change is absorbed silently` (dated 2026-09-01 → `[]`, id now known).
  - `features are fetched only when a follower wants them` and dated via `albumDates`.
  - `clean and explicit versions arrive as one detection with variants`.
  - `ApiBackoff pauses the watcher until Retry-After`.
  - `errors back off that artist exponentially` (`nextCheckAt − now === backoffMs(1)`).
  - `artist without followers is untracked`.
  - `stops claiming when the fresh budget is empty` (`freshPerMin` 1, two due artists → one checked, other rescheduled +60 s).
- [ ] **Step 2: Run** `npx vitest run tests/unit/releaseWatcher.test.ts` → FAIL.
- [ ] **Step 3: Implement** `services/releases/watcher.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(releases): release watcher with baseline, budget and backoff`.

---

### Task 5: Notifier (`services/releases/notifier.ts`)

**Files:**
- Create: `services/releases/notifier.ts`
- Create: `tests/unit/helpers/fakeTransport.ts`
- Test: `tests/unit/releaseNotifier.test.ts`

**Interfaces:**
- Consumes: Task 3 store/types, Task 4 `DetectedRelease`, `ReleaseSink`.
- Produces:
```ts
export interface PushPayload { title: string; body: string; icon: string | null; url: string; tag: string }
export type DmResult = "sent" | "blocked" | "failed";
export type ChannelResult = "sent" | "failed" | FeedErrorCode;
export type PushResult = "sent" | "gone" | "failed";
export interface ReleaseTransport {
  sendDM(userId: string, releases: ReleaseRecord[], locale: string | null): Promise<DmResult>;   // >1 release = digest card
  sendChannel(feed: FeedRecord, releases: ReleaseRecord[]): Promise<ChannelResult>;
  sendPush(sub: PushSubRecord, payload: PushPayload): Promise<PushResult>;
}
export const CHANNEL_DIGEST_THRESHOLD = 4;
export function pushPayloadFor(releases: ReleaseRecord[]): PushPayload;   // 1: "New single · Artist" / name, cover.medium, url; n: "N new releases" / names joined, url `${SITE_URL}/releases`, tag = sorted ids joined
export interface NotifySummary { users: number; channels: number; dmBlocked: number; channelErrors: number; pushSent: number }
export class ReleaseNotifier implements ReleaseSink {
  constructor(deps: { store: ReleaseStore; transport: ReleaseTransport; now?: () => Date });
  notify(detected: DetectedRelease[]): Promise<NotifySummary>;
}
```
Algorithm: build `ReleaseRecord` per detection (`artistIds` as stored by the watcher; fetch via store or rebuild identically). `followersOf(artistIds)` → skip `muted` and `!filterAllows(f.filters, release, kind)`. User follow → target `user:<ownerId>`. Guild follow → `getFeed(ownerId)`; skip unless `enabled && channelId`; target `channel:<channelId>`. `insertDelivery` gate; queue per target. Then per user: `prefs = getPrefs`; chunks = all-in-one if `length >= prefs.digestThreshold` else one per release; `prefs.dm` → `sendDM`; `"blocked"` → `updatePrefs({dmBlockedAt: now})`; `"sent"` with `dmBlockedAt` set → `updatePrefs({dmBlockedAt: null})`; `prefs.push` → every subscription `sendPush(sub, pushPayloadFor(chunk))`, `"gone"` → `removePushSubscription`, `"sent"` → `markPushSuccess`. Per channel: chunks by `CHANNEL_DIGEST_THRESHOLD`; error code → `upsertFeed({lastError: {code, at: now}})`; `"sent"` → `upsertFeed({lastError: null, lastPostAt: now})`. Record statuses with `setDeliveryStatus`. One failing recipient never stops the others.

- [ ] **Step 1: Write failing tests** (memory store, `FakeTransport` records calls and returns scripted results):
  - `notifies a collab once per target` — user follows both artists of one release, and is in a guild whose feed follows one of them → exactly 1 `sendDM` for the user and 1 `sendChannel`.
  - `second notify of the same release sends nothing`.
  - `respects mute and filters` (muted follow and `singles: false` → no send).
  - `blocked DM sets dmBlockedAt and a later success clears it`.
  - `digest: 4 releases for one user become one DM, 3 stay separate` (default threshold 4).
  - `push: sends to every subscription and removes gone ones`.
  - `records feed error and clears it on success` (`"missing_send"` → `lastError.code === "missing_send"`; then `"sent"` → `lastError === null`).
  - `disabled or channel-less feeds are skipped`.
  - `pushPayloadFor` single and multi wording/url.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(releases): notifier with per-target dedupe, digests and status tracking`.

---

### Task 6: Discord transport, release card and web-push sender

**Files:**
- Create: `services/releases/card.ts`, `services/releases/discordTransport.ts`, `services/releases/push.ts`
- Modify: `package.json`, `package-lock.json` (add `web-push` + `@types/web-push`)
- Modify: `locales/en.json` (new top-level `"releases"` object — card keys here, command keys in Task 8/9)
- Test: `tests/unit/releaseCard.test.ts`

**Interfaces:**
- Consumes: Task 5 `ReleaseTransport`, `PushPayload`; `utils/i18n` (`i18n`, `runWithLocale`, `toBotLocale`); `SITE_URL` from `shared/links.ts`.
- Produces:
```ts
// card.ts
export type CardSurface = "dm" | "channel" | "preview";
export function buildReleaseCard(releases: ReleaseRecord[], opts: { surface: CardSurface; now: Date }): ContainerBuilder;  // single or digest
// discordTransport.ts
export function createDiscordTransport(client: Client, deps: { push: PushSender | null; guildLocale: (guildId: string) => Promise<BotLocale> }): ReleaseTransport;
export function feedPermissionProblem(channel: GuildBasedChannel | null, me: GuildMember | null): FeedErrorCode | null;
// push.ts
export type PushSender = (sub: PushSubRecord, payload: PushPayload) => Promise<PushResult>;
export function createPushSender(env?: NodeJS.ProcessEnv): PushSender | null;   // null unless VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT all set
```
Card (single): accent `0x1db954`; text `### 🎵 {typeLabel} · {artists}` / `**{name}**` / date line (`<t:unix:D>`; future → `releases.card.outOn`) and track count; thumbnail = `cover.large`; `variants > 0` → `releases.card.moreVersions`; buttons row: `releases:play:<id>` (🎧 Play), link button "Spotify" → `url`, and `releases:follow:<artistIds[0]>` on `channel`/`preview` or `releases:mute:<artistIds[0]>` on `dm`. Digest: `### 🎵 {count} new releases`, one line per release `[{name}](url) — {artists} · {typeLabel}` (≤10 shown, then `releases.card.andMore`), link button to `${SITE_URL}/releases`. Card keys under `releases.card.*`: `album`, `single`, `ep`, `compilation`, `feature`, `prerelease`, `outOn` (`Out {date}`), `released` (`Released {date}`), `tracks` (`{count} tracks`), `moreVersions` (`+{count} more versions`), `digestTitle` (`{count} new releases`), `andMore` (`…and {count} more`), `play`, `follow`, `mute`, `openInbox`, `spotify`.
Transport: DM = `client.users.send(userId, {components: [card], flags: IsComponentsV2, allowedMentions: {parse: []}})` inside `runWithLocale(toBotLocale(locale) ?? "en")`; `DiscordAPIError.code === 50007` → `"blocked"`. Channel: guild not cached → `bot_not_in_guild`; channel missing/not text-based → `channel_gone`; then `feedPermissionProblem` (ViewChannel → `missing_access`, SendMessages → `missing_send`, EmbedLinks → `missing_embed` — verify on a real send whether V2 thumbnails need EmbedLinks; drop that check if not); role ping: prepend a text display `<@&roleId>` and `allowedMentions: {roles: [roleId]}`; Discord 50001/50013 on send map to `missing_access`/`missing_send`. Push = `push(sub, payload)` or `"failed"` when no sender; `web-push` 404/410 → `"gone"`.

- [ ] **Step 1: Install dependency** in the main checkout (junction target): `cd "C:/Users/airau/Desktop/My Proyects/music-bot" && npm install web-push@3 && npm install -D @types/web-push@3`, then copy the resulting `web-push`/`@types/web-push` lines into the worktree's `package.json` and run `npm install --package-lock-only` in the worktree. Verify `node -e "require('web-push')"` from the worktree → no error. Do NOT commit the main checkout's package files.
- [ ] **Step 2: Write failing tests** `tests/unit/releaseCard.test.ts` (render `card.toJSON()`): `single DM card has play, Spotify link and mute buttons`; `channel card has follow instead of mute`; `future release says Out <date>`; `digest lists every release and links the inbox`; `feedPermissionProblem maps missing ViewChannel/SendMessages` (fake channel with `permissionsFor()` returning a `PermissionsBitField`).
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement** the three files and the `releases.card` keys. **Step 5: Run** → PASS; `npx ts-node --transpile-only scripts/dryRunCommands.ts` still passes.
- [ ] **Step 6: Commit** `feat(releases): release card, Discord transport and web-push sender`.

---

### Task 7: Follow service and release runtime wiring

**Files:**
- Create: `services/releases/follows.ts`, `services/releases/index.ts`, `services/releases/jobs.ts`
- Modify: `structs/Bot.ts` (primary-only startup block, next to the metrics snapshot start)
- Modify: `services/debugPanel.ts` (selftest action `release_check`)
- Test: `tests/unit/releaseFollows.test.ts`, `tests/unit/releaseJobs.test.ts`

**Interfaces:**
- Consumes: Tasks 2–6.
- Produces:
```ts
// follows.ts
export type FollowOutcome = { ok: true; status: "added" | "exists"; artist: ArtistSummary; latest: ReleaseSummary | null } | { ok: false; reason: "not_found" | "limit" | "invalid" | "unavailable" };
export class FollowService {
  constructor(deps: { store: ReleaseStore; source: ReleaseSource; baseline?: (artistId: string) => Promise<TrackedArtistRecord | null>; now?: () => Date });
  follow(owner: { type: OwnerType; id: string }, ref: string, by: string): Promise<FollowOutcome>;   // ref = id, URI, link (parseArtistRef) — names are resolved by the caller's autocomplete
  unfollow(owner: { type: OwnerType; id: string }, artistId: string): Promise<boolean>;
  list(owner: { type: OwnerType; id: string }): Promise<(FollowRecord & { latest: ReleaseSummary | null })[]>;
  setFilters(owner: { type: OwnerType; id: string }, artistId: string, filters: ReleaseFilters): Promise<boolean>;
  setMuted(owner: { type: OwnerType; id: string }, artistId: string, muted: boolean): Promise<boolean>;
  latestFeed(userId: string, days: number): Promise<ReleaseRecord[]>;   // releases of followed artists in the last `days`
}
// index.ts — the one place that builds the singletons
export interface ReleaseRuntime { store: ReleaseStore; source: ReleaseSource; follows: FollowService; watcher: ReleaseWatcher | null; notifier: ReleaseNotifier | null }
export function releases(): ReleaseRuntime;                 // lazy; watcher/notifier null until startReleases ran
export function startReleases(client: Client): void;        // primary only; respects RELEASES_ENABLED; starts watcher + job poller
export function runFeedTest(guildId: string, userId: string): Promise<string>;  // "sent" | FeedErrorCode | "no_channel"
export function runPushTest(userId: string): Promise<string>;                   // "sent:<n>" | "none" | "unconfigured"
// jobs.ts
export class ReleaseJobRunner {
  constructor(deps: { runFeedTest(guildId: string, userId: string): Promise<string>; runPushTest(userId: string): Promise<string>; pollMs?: number });
  start(): void; stop(): void;
  runOnce(): Promise<number>;    // claims pending jobs (status pending → processing), runs, writes completed/failed + result/error; returns count
}
```
`follow`: `parseArtistRef` → invalid; `source.artist(id)` null → `not_found`; `ApiBackoff` → `unavailable`; `store.addFollow` limit → `limit`; then `store.ensureTracked`; if not baselined and `baseline` given → await it (bot path) so `latest` is in the reply; returns `latest` from the tracked record. Feed test = render `buildReleaseCard` for the artist's latest release (or a sample) with surface `preview`, post via transport `sendChannel`; result string `"sent"` or the `FeedErrorCode`. Push test = `sendPush` to each of the user's subscriptions; result `"sent:<n>"` or `"none"`. DebugPanel: `action=release_check&artist=<id>` → `releases().watcher?.checkNow(id)` → JSON of detections.

- [ ] **Step 1: Write failing tests**: `follow by link adds a follow and returns the latest release after baseline`; `follow returns limit at 100`; `follow returns not_found for unknown artist`; `unavailable when the API backs off`; `list joins each follow with its tracked latest release`; `job runner completes a push_test job and fails an unknown kind` (memory job queue injected through a small `JobQueue` interface `{claimPending(limit): Promise<Job[]>; finish(id, ok, text): Promise<void>}` — Mongo version in `jobs.ts`, memory version in the test).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; in `structs/Bot.ts` primary block add `try { const { startReleases } = await import("../services/releases"); startReleases(this.client); } catch (error) { console.error("⚠️ Release alerts failed to start:", error); }`.
- [ ] **Step 4: Run** `npx vitest run tests/unit` → all PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `feat(releases): follow service, runtime wiring and dashboard job runner`.

---

### Task 8: `/releases` command and components

**Files:**
- Create: `commands/releases.ts`, `services/releases/views.ts`
- Modify: `shared/permissions.ts` (`COMMAND_GROUPS`: `releases: null`, `releasefeed: "settings"`)
- Modify: `services/spotify.ts` (`SpotifyTrack.artistIds: string[]` from `artists.items[].uri`)
- Modify: `services/playerPanel.ts` (row with lyrics/save gets `releases:followtrack` 🔔 button, label key `player.followButton`)
- Modify: `locales/en.json` (`releases.*`, `player.followButton`)
- Test: `tests/unit/releaseViews.test.ts`; offline payload check `scripts/dryRunCommands.ts`

**Interfaces:**
- Consumes: Task 7 `releases()`, `FollowService`; Task 6 `buildReleaseCard`; `utils/playFlow.ts` `enqueue`, `playGate`, `playRejectionMessage`, `playErrorMessage`; `services/fleet/dispatcher.ts` `dispatchPlay`; `registerComponentHandler`.
- Produces:
```ts
// views.ts
export function buildFollowList(userId: string, follows: (FollowRecord & { latest: ReleaseSummary | null })[], page: number, prefs: PrefsRecord): ContainerBuilder;
export function buildFollowedReply(outcome: Extract<FollowOutcome, { ok: true }>, prefs: PrefsRecord): ContainerBuilder;
export function buildLatestFeed(releases: ReleaseRecord[]): ContainerBuilder;
export async function artistAutocomplete(query: string, source: ReleaseSource): Promise<{ name: string; value: string }[]>;  // ≤25, value = artist id, name "Artist ✔" ≤100 chars; empty query → []
```
Command (`category: "playlists"`, `userInstallable: true`): subcommands `follow artist:<string, autocomplete, required>`, `unfollow artist:<string, autocomplete over own follows>`, `list`, `latest`, `alerts dm:<boolean>` (turn DM alerts on/off; reply links `${SITE_URL}/releases` for browser alerts). Every reply ephemeral. Every reply shows the blocked-DM banner (`releases.dmBlocked`) when `prefs.dmBlockedAt` is set. Store `prefs.locale` from `interaction.locale` on each use.
Component namespace `releases` (args after the namespace): `play:<releaseId>` (guild: `playGate` + `dispatchPlay`/`enqueue` with the release `url`; first verify a Spotify album link plays through `enqueue`; if not, resolve tracks with `services/collectionImport.ts` `resolvePlaylist` and queue them like `/collections play`; DM: ephemeral `releases.playInServer` with the link), `follow:<artistId>`, `mute:<artistId>`, `unmute:<artistId>`, `unfollow:<artistId>`, `undo:<artistId>`, `page:<n>`, `filter:<artistId>:<albums|singles|compilations|features>` (toggle), `followtrack` (panel: current track → `SpotifyService.searchTrack(title author)` → `artistIds[0]` → follow; ephemeral with Undo; no match → `releases.trackNoArtist`).
Required `en.json` keys (English copy is final; translations in Task 13): `releases.description`, `releases.sub.{follow,unfollow,list,latest,alerts}`, `releases.opt.{artist,dm}`, `releases.followed` (`🔔 You're following **{artist}**.`), `releases.alreadyFollowing`, `releases.latestRelease` (`Latest: **{name}** · {date}`), `releases.noLatest`, `releases.hintDm` (`I'll DM you when they release something new.`), `releases.hintPush`, `releases.unfollowed`, `releases.notFollowing`, `releases.notFound` (`I couldn't find that artist on Spotify. Try the autocomplete or paste their Spotify link.`), `releases.limit` (`You can follow up to {limit} artists.`), `releases.unavailable`, `releases.empty`, `releases.suggestTitle`, `releases.listTitle`, `releases.latestTitle`, `releases.latestEmpty`, `releases.dmOn`, `releases.dmOff`, `releases.dmBlocked` (`⚠️ I can't DM you. Allow DMs from server members, or turn on browser alerts at {url}.`), `releases.muted`, `releases.unmuted`, `releases.filters.{albums,singles,compilations,features}`, `releases.playInServer`, `releases.trackNoArtist`, `releases.undo`, `releases.undone`, `releases.error`, `player.followButton` (`Follow artist`).

- [ ] **Step 1: Write failing tests** `tests/unit/releaseViews.test.ts`: `follow list shows each artist with latest release and paging buttons`; `followed reply shows the DM hint, or the blocked banner when DMs failed`; `artistAutocomplete returns ids as values and caps at 25`; `empty list suggests artists` (pass suggestions in).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** views, command, component handler, panel button, `SpotifyTrack.artistIds`, en.json keys, `COMMAND_GROUPS`. Empty-list suggestions: top 5 distinct authors from `PlayHistoryService` for this user in this guild, resolved through `artistAutocomplete(author)[0]`.
- [ ] **Step 4: Run** `npx vitest run tests/unit` → PASS; `npx ts-node --transpile-only scripts/dryRunCommands.ts` → passes payload limits with the new command; `node -e "const j=require('./locales/en.json'); console.log(Object.keys(j.releases).length)"` > 0.
- [ ] **Step 5: Commit** `feat(releases): /releases command, follow buttons and panel follow`.

---

### Task 9: `/releasefeed` command

**Files:**
- Create: `commands/releasefeed.ts`
- Modify: `services/releases/views.ts` (`buildFeedView`), `locales/en.json` (`releasefeed.*`)
- Test: `tests/unit/releaseViews.test.ts` (extend)

**Interfaces:**
- Consumes: Task 7 `releases()`, `ReleaseJobRunner` feed-test logic (export `runFeedTest(guildId, userId)` from `services/releases/index.ts`), Task 8 `artistAutocomplete`, `canUse`, `denialMessage`.
- Produces: `export function buildFeedView(feed: FeedRecord | null, follows: (FollowRecord & { latest: ReleaseSummary | null })[]): ContainerBuilder;`

Command: guild-only, `setDefaultMemberPermissions(ManageGuild)`, runtime `canUse(member, "settings")` (refuse with `denialMessage`). Subcommands: `channel channel:<text channel, required> role:<role, optional>` (upsert feed, `enabled: true`, `configuredBy`, then run the feed test and report), `follow artist:<autocomplete>`, `unfollow artist:<autocomplete over the feed>`, `list` (feed view incl. `lastError` as a readable line per code: `releasefeed.error.{missing_access,missing_send,missing_embed,channel_gone,bot_not_in_guild}`), `test`, `off` (`enabled: false`). Replies ephemeral. `follow` without a configured channel still works and reminds to set one (`releasefeed.noChannel`). Keys: `releasefeed.description`, `releasefeed.sub.{channel,follow,unfollow,list,test,off}`, `releasefeed.opt.{channel,role,artist}`, `releasefeed.channelSet` (`New releases will be posted in {channel}.`), `releasefeed.roleSet`, `releasefeed.followed`, `releasefeed.unfollowed`, `releasefeed.limit`, `releasefeed.noChannel`, `releasefeed.testSent`, `releasefeed.off`, `releasefeed.listTitle`, `releasefeed.empty`, `releasefeed.error.*`.

- [ ] **Step 1: Write failing tests**: `feed view shows channel, role, artists and the error line`; `feed view without channel shows the setup hint`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** tests + `scripts/dryRunCommands.ts` → PASS.
- [ ] **Step 5: Commit** `feat(releases): /releasefeed server feed command`.

---

### Task 10: Dashboard models, release API routes and push routes

**Files:**
- Create: `dashboard/src/lib/models/Releases.ts` (same schemas/collection names as `models/Releases.ts`, `mongoose.models.X || model(...)` pattern)
- Create: `dashboard/src/lib/releases.ts` (server helpers)
- Create routes: `dashboard/src/app/api/releases/search/route.ts`, `dashboard/src/app/api/releases/follows/route.ts`, `dashboard/src/app/api/releases/prefs/route.ts`, `dashboard/src/app/api/releases/inbox/route.ts`, `dashboard/src/app/api/push/key/route.ts`, `dashboard/src/app/api/push/subscription/route.ts`, `dashboard/src/app/api/push/test/route.ts`, `dashboard/src/app/api/guilds/[guildId]/releases/route.ts`, `dashboard/src/app/api/guilds/[guildId]/releases/test/route.ts`
- Test: `dashboard/src/lib/releases.test.ts`

**Interfaces:**
- Consumes: `../../../shared/releases` (Task 1), `@/auth`, `@/lib/mongodb`, `@/lib/guild-access` (`getGuildAccess`, `requireGroup`), `@/lib/admin/guards` (`isSameOrigin`).
- Produces (`dashboard/src/lib/releases.ts`):
```ts
export async function sessionUserId(): Promise<string | null>;
export async function searchArtists(query: string): Promise<ArtistSummary[]>;           // fetch RELEASES_API_BASE /search?type=artists&limit=10, 8 s timeout, Next revalidate 600
export async function lookupArtist(ref: string): Promise<ArtistSummary | null>;         // parseArtistRef → /artist_overview?id=&slim=1
export async function followArtist(owner: { type: "user" | "guild"; id: string }, artist: ArtistSummary, by: string): Promise<"added" | "exists" | "limit">; // also upserts TrackedArtist {baselined:false, nextCheckAt: now}
export function parsePushSubscription(body: unknown): { endpoint: string; keys: { p256dh: string; auth: string } } | null;  // https endpoint ≤ 1000 chars, base64url keys
export function parsePrefsPatch(body: unknown): Partial<{ dm: boolean; push: boolean; digestThreshold: number }> | null;  // digestThreshold 2..20
export function parseFollowBody(body: unknown): { artist: string; filters?: ReleaseFilters } | null;   // artist = id/link
export async function enqueueReleaseJob(kind: "feed_test" | "push_test", userId: string, guildId?: string): Promise<{ ok: boolean; result?: string; error?: string }>; // insert pending, poll every 500 ms up to 10 s
```
Route contracts (all JSON; 401 without session; mutating methods check `isSameOrigin` → 403):
- `GET /api/releases/search?q=` (2–100 chars) → `{ artists: ArtistSummary[] }`.
- `GET /api/releases/follows` → `{ follows: (Follow & { latest })[], limit: 100 }`; `POST {artist, filters?}` → 201 `{ follow }` | 200 exists | 404 unknown artist | 409 `{error:"limit"}`; `PATCH {artistId, filters?, muted?}` → `{ ok }`; `DELETE ?artistId=` → `{ ok }`.
- `GET /api/releases/prefs` → `PrefsRecord` (+ `pushConfigured: boolean`); `PATCH` → updated prefs.
- `GET /api/releases/inbox?limit=50` → `{ items: { release, createdAt, status }[] }` (target `user:<me>`, 90 days).
- `GET /api/push/key` → `{ publicKey: string | null }` from `VAPID_PUBLIC_KEY`.
- `POST /api/push/subscription` (body = `PushSubscription.toJSON()`) → upsert by endpoint for this user and set `prefs.push = true`; `DELETE {endpoint}` → remove (only own), set `prefs.push = false` when none remain.
- `POST /api/push/test` → `enqueueReleaseJob("push_test", me)`.
- `GET /api/guilds/[guildId]/releases` (any member) → `{ feed, follows, canEdit, limit: 50 }`; `PUT {channelId?, roleId?, enabled?, follow?: string, unfollow?: string}` → needs `settings`; `channelId`/`roleId` must be snowflakes from the guild (validate against `/meta` data: reuse `fetchGuildChannels`/`fetchGuildRoles` from `@/lib/discord-server` or the meta route's helpers).
- `POST /api/guilds/[guildId]/releases/test` → needs `settings` → `enqueueReleaseJob("feed_test", me, guildId)`.

- [ ] **Step 1: Write failing tests** `dashboard/src/lib/releases.test.ts`: `parsePushSubscription accepts a browser subscription and rejects http or missing keys`; `parsePrefsPatch clamps and drops junk`; `parseFollowBody accepts ids and links, rejects names`.
- [ ] **Step 2: Run** `cd dashboard && npx vitest run src/lib/releases.test.ts` → FAIL.
- [ ] **Step 3: Implement** models, helpers, routes.
- [ ] **Step 4: Run** tests → PASS; `cd dashboard && npx tsc --noEmit` → no new errors.
- [ ] **Step 5: Commit** `feat(dashboard): release follow, prefs, inbox, push and feed APIs`.

---

### Task 11: Dashboard `/releases` page and browser alerts

**Files:**
- Create: `dashboard/public/sw.js`
- Create: `dashboard/src/lib/push-client.ts`
- Create: `dashboard/src/app/(dashboard)/releases/page.tsx`, `dashboard/src/app/(dashboard)/releases/ReleasesClient.tsx`
- Create: `dashboard/src/components/fest/releases/ArtistSearch.tsx`, `FollowingGrid.tsx`, `AlertSettings.tsx`, `Inbox.tsx`, `demoReleases.ts`
- Modify: `dashboard/src/components/fest/TopBar.tsx` (`ROOT_TABS` + account menu entry "Releases", lucide `BellRing` icon)
- Test: `dashboard/src/lib/push-client.test.ts`

**Interfaces:**
- Consumes: Task 10 routes; `components/fest/ui.tsx` (`Button`, `TextInput`, `Switch`, `BillHeading`, `cx`), `PageHead`, `useToast`.
- Produces (`push-client.ts`):
```ts
export function urlBase64ToUint8Array(base64url: string): Uint8Array;
export function pushSupported(): boolean;    // serviceWorker + PushManager + Notification in window
export async function currentSubscription(): Promise<PushSubscription | null>;
export async function enableBrowserAlerts(): Promise<"enabled" | "denied" | "unsupported" | "unconfigured">;  // register /sw.js, requestPermission, subscribe(userVisibleOnly, key from /api/push/key), POST /api/push/subscription
export async function disableBrowserAlerts(): Promise<void>;   // unsubscribe + DELETE
```
`sw.js`: `push` → `event.waitUntil(self.registration.showNotification(data.title, { body, icon, badge: "/icon.svg", tag, data: { url } }))`; `notificationclick` → close, focus an open client on the same URL or `clients.openWindow(url)`.
Page: `PageHead` "Releases"; search field (debounce 300 ms, min 2 chars) → result cards (avatar, name, verified mark, Follow/Following button; follow by id); "Following" grid (avatar, name, latest release with cover + date, filter chips toggling `PATCH`, mute, unfollow) with count `n / 100`; "Alerts" panel: DM switch (blocked warning when `dmBlockedAt`), browser alerts switch (states: unsupported / blocked by browser / not configured on server / on) + "Send test" button; "Inbox" list (cover, name, artists, type, relative date, Spotify link). Demo mode (`NEXT_PUBLIC_DASH_DEMO=1` without session) uses `demoReleases.ts` fixtures and makes no requests, like `CollectionsClient`.

- [ ] **Step 1: Write failing test** `push-client.test.ts`: `urlBase64ToUint8Array decodes a VAPID key to 65 bytes` (use a real generated public key literal) and `pushSupported is false without serviceWorker`.
- [ ] **Step 2: Run** `cd dashboard && npx vitest run src/lib/push-client.test.ts` → FAIL.
- [ ] **Step 3: Implement** files above following `DESIGN.md`.
- [ ] **Step 4: Run** tests → PASS; `cd dashboard && npx tsc --noEmit && npx next build` → succeeds. Manual: `cd dashboard && npm run dev` with demo env, open `http://localhost:4123/releases`, screenshot desktop and ~400 px widths (Playwright MCP; save under `.playwright-mcp/`).
- [ ] **Step 5: Commit** `feat(dashboard): releases page with browser alerts and inbox`.

---

### Task 12: Dashboard guild "Releases" tab

**Files:**
- Create: `dashboard/src/app/(dashboard)/servers/[guildId]/releases/page.tsx`
- Create: `dashboard/src/components/fest/releases/FeedScreen.tsx`
- Modify: `dashboard/src/components/fest/TopBar.tsx` (`GUILD_TABS` gets `{ href: "/releases", label: "Releases" }` after Settings)
- Modify: `dashboard/src/lib/dash/demo.ts` (`demoReleaseFeed()`), `dashboard/src/lib/dash/hooks.ts` (`useReleaseFeed()` via `useGuildResource("releases", demoReleaseFeed)`)

**Interfaces:**
- Consumes: Task 10 guild routes; `useGuildMeta()` (text channels, roles), `useGuildSave()`, `ArtistSearch` from Task 11.
- Produces: `export function FeedScreen(): JSX.Element`.

Screen: status banner (feed off / no channel / `lastError` per code with the fix in plain words, e.g. "Bypass can't send messages in #new-music — give it Send Messages there"); channel `Select` (text channels), optional role `Select` ("No ping" default); enable switch; artist list with search-to-add (reuses `ArtistSearch` in "add to server" mode) and remove, count `n / 50`; "Send test post" button showing the job result inline. Read-only (disabled controls + note) when `canEdit` is false.

- [ ] **Step 1: Implement** (UI-only task; behavior is covered by Task 10 route tests).
- [ ] **Step 2: Verify** `cd dashboard && npx tsc --noEmit && npx next build` → succeeds; demo screenshot of `/servers/demo/releases` at desktop and ~400 px.
- [ ] **Step 3: Commit** `feat(dashboard): server release feed tab`.

---

### Task 13: Translations, docs, config, final verification

**Files:**
- Modify: `locales/*.json` (via script), `Commands.md`, `UPDATES.md`, `shared/changelog.ts` (new entry), `services/helpMenu.ts` if commands are listed by hand, `config.json.example` / `.env.example` (whichever documents env), `docker-compose.yml` only if env is passed explicitly per service.

- [ ] **Step 1: Translate** new keys: `node scripts/translateLocales.mjs --dry` (expect only `releases.*`, `releasefeed.*`, `player.followButton` missing), then run the 27 locales in parallel groups (see memory: 7 groups), then validate placeholders: `node -e` script asserting every `{name}` placeholder in `en.json` `releases`/`releasefeed` keys exists in each locale's string → prints `ok`.
- [ ] **Step 2: Docs** — `Commands.md` sections for `/releases` and `/releasefeed`; `UPDATES.md` + `shared/changelog.ts` entry "Artist release alerts"; env docs: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `RELEASES_FRESH_CALLS_PER_MIN`, `RELEASES_ENABLED` (bot) and `VAPID_PUBLIC_KEY` (dashboard).
- [ ] **Step 3: Full verification** — `npx vitest run --dir tests/unit` → all pass; `npx tsc --noEmit -p .` → clean; `npx ts-node --transpile-only scripts/dryRunCommands.ts` → pass; `cd dashboard && npx vitest run --dir src && npx next build` → pass.
- [ ] **Step 4: Commit** `docs(releases): translations, command docs, changelog and env`.
- [ ] **Step 5: Hand-off for deploy (needs owner OK):** merge `origin/music` into the branch, re-run Step 3, then ask the owner before pushing to `music` and deploying. Deploy recipe (memory "music-bot deployment"): generate VAPID keys with `npx web-push generate-vapid-keys --json` piped straight into box83 `/root/music-bot/.env` and `dashboard/.env` (never printed), `git pull` on box83, `COMPOSE_BAKE=false docker compose --profile fleet up -d --build bot bot-2 bot-3 bot-4 dashboard`. Live check: follow an artist with `/releases follow`, run DebugPanel `action=release_check&artist=<id>` inside the container, confirm `trackedartists` doc baselined; `/releasefeed test` in the support server's staff channel posts a card.
