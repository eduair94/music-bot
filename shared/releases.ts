/**
 * Artist release alerts: parsing of the trustpilot Spotify API payloads and
 * the rules that decide what counts as new music. Pure and dependency-free:
 * imported by the bot (watcher, commands) and by the dashboard API.
 *
 * Spec: docs/superpowers/specs/2026-11-27-artist-release-alerts-design.md
 */

// ---------------------------------------------------------------- types

export type ReleaseType = "ALBUM" | "SINGLE" | "EP" | "COMPILATION";
export type ReleasePrecision = "DAY" | "MONTH" | "YEAR";
/** release = the artist's own album/single, feature = appears on someone else's, prerelease = announced (pre-save). */
export type ReleaseKind = "release" | "feature" | "prerelease";

export interface ArtistSummary {
  id: string;
  name: string;
  image: string | null;
  verified: boolean;
}

export interface ReleaseCover {
  small: string | null;
  medium: string | null;
  large: string | null;
}

export interface ReleaseSummary {
  id: string;
  name: string;
  type: ReleaseType;
  /** ISO date or date-time; null when Spotify gave none. */
  date: string | null;
  precision: ReleasePrecision | null;
  cover: ReleaseCover;
  /** https://open.spotify.com/album/<id> */
  url: string;
  trackCount: number | null;
  /** Primary artists; empty when the payload doesn't list them (discography lists). */
  artists: { id: string; name: string }[];
}

export interface DiscographyCounts {
  albums: number;
  singles: number;
  compilations: number;
}

export interface ReleaseFilters {
  albums: boolean;
  singles: boolean;
  compilations: boolean;
  features: boolean;
}

export type FeedErrorCode = "missing_access" | "missing_send" | "missing_embed" | "channel_gone" | "bot_not_in_guild";
export type DeliveryTarget = `user:${string}` | `channel:${string}`;

// ------------------------------------------------------------ constants

export const RELEASES_API_BASE = "https://trustpilot.digitalshopuy.com/spotify-data";
export const DEFAULT_FILTERS: ReleaseFilters = Object.freeze({ albums: true, singles: true, compilations: false, features: false });
export const LIMITS = Object.freeze({ personalFollows: 100, serverArtists: 50, knownReleaseIds: 300, knownFeatureIds: 100 } as const);
export const NEW_RELEASE_WINDOW_DAYS = 21;
export const BASE_CADENCE_MS = 30 * 60_000;
export const FULL_CHECK_MS = 24 * 3600_000;
export const MAX_BACKOFF_MS = 6 * 3600_000;
export const INBOX_DAYS = 90;
export const DEFAULT_DIGEST_THRESHOLD = 4;

const DAY_MS = 24 * 3600_000;
const ID_RE = /^[0-9A-Za-z]{22}$/;

// -------------------------------------------------------------- helpers

type Json = Record<string, any>;

function obj(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function arr(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** "spotify:album:<id>" → "<id>" when it has the expected kind. */
function idFromUri(uri: unknown, kind: string): string | null {
  const text = str(uri);
  if (!text) return null;
  const parts = text.split(":");
  if (parts.length === 3 && parts[0] === "spotify" && parts[1] === kind && ID_RE.test(parts[2])) return parts[2];
  return null;
}

function pickCover(sources: unknown): ReleaseCover {
  const list = arr(sources)
    .map((s) => ({ url: str(obj(s)?.url), width: num(obj(s)?.width) ?? 0 }))
    .filter((s): s is { url: string; width: number } => Boolean(s.url))
    .sort((a, b) => a.width - b.width);
  if (list.length === 0) return { small: null, medium: null, large: null };
  const medium = list.find((s) => s.width >= 300) ?? list[list.length - 1];
  return { small: list[0].url, medium: medium.url, large: list[list.length - 1].url };
}

function avatar(sources: unknown): string | null {
  const list = arr(sources)
    .map((s) => ({ url: str(obj(s)?.url), width: num(obj(s)?.width) ?? 0 }))
    .filter((s): s is { url: string; width: number } => Boolean(s.url));
  if (list.length === 0) return null;
  return (list.find((s) => s.width === 320) ?? list.sort((a, b) => b.width - a.width)[0]).url;
}

function releaseType(value: unknown): ReleaseType {
  const text = String(value ?? "").toUpperCase();
  return text === "SINGLE" || text === "EP" || text === "COMPILATION" ? text : "ALBUM";
}

function precisionOf(value: unknown): ReleasePrecision | null {
  const text = String(value ?? "").toUpperCase();
  return text === "DAY" || text === "MONTH" || text === "YEAR" ? text : null;
}

function albumUrl(id: string): string {
  return `https://open.spotify.com/album/${id}`;
}

function artistsOf(value: unknown): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  for (const item of arr(obj(value)?.items ?? value)) {
    const o = obj(item);
    const id = idFromUri(o?.uri, "artist") ?? (ID_RE.test(String(o?.id ?? "")) ? String(o?.id) : null);
    const name = str(o?.profile?.name) ?? str(o?.name);
    if (id && name) out.push({ id, name });
  }
  return out;
}

/** One release object from the GraphQL discography / appears-on payloads. */
function graphRelease(raw: unknown): ReleaseSummary | null {
  const o = obj(raw);
  if (!o) return null;
  const id = (ID_RE.test(String(o.id ?? "")) ? String(o.id) : null) ?? idFromUri(o.uri, "album");
  const name = str(o.name);
  if (!id || !name) return null;
  const date = obj(o.date);
  return {
    id,
    name,
    type: releaseType(o.type),
    date: str(date?.isoString),
    precision: str(date?.isoString) ? precisionOf(date?.precision) ?? "DAY" : null,
    cover: pickCover(o.coverArt?.sources),
    url: albumUrl(id),
    trackCount: num(o.tracks?.totalCount),
    artists: artistsOf(o.artists)
  };
}

// --------------------------------------------------------------- parsers

export function isSpotifyId(id: string): boolean {
  return ID_RE.test(id);
}

/** Artist id from an id, a `spotify:artist:` URI or an open.spotify.com artist link. */
export function parseArtistRef(input: string): string | null {
  const text = String(input ?? "").trim();
  if (!text) return null;
  if (ID_RE.test(text)) return text;
  const fromUri = idFromUri(text, "artist");
  if (fromUri) return fromUri;
  try {
    const url = new URL(text);
    if (!/(^|\.)spotify\.com$/i.test(url.hostname)) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    const at = parts.indexOf("artist");
    const id = at >= 0 ? parts[at + 1] : undefined;
    return id && ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** `/search?type=artists` → artists. */
export function parseArtistSearch(payload: unknown): ArtistSummary[] {
  const items = arr(obj(obj(payload)?.artists)?.items);
  const out: ArtistSummary[] = [];
  for (const item of items) {
    const data = obj(obj(item)?.data);
    const id = idFromUri(data?.uri, "artist");
    const name = str(data?.profile?.name);
    if (!id || !name) continue;
    out.push({
      id,
      name,
      image: avatar(data?.visuals?.avatarImage?.sources),
      verified: data?.onPlatformReputationTrait?.verification?.isVerified === true || data?.profile?.verified === true
    });
  }
  return out;
}

/** `/artist_overview` → the artist itself. */
export function parseArtistOverview(payload: unknown): ArtistSummary | null {
  const a = obj(obj(obj(payload)?.data)?.artistUnion) ?? obj(obj(obj(payload)?.data)?.artist);
  if (!a) return null;
  const id = (ID_RE.test(String(a.id ?? "")) ? String(a.id) : null) ?? idFromUri(a.uri, "artist");
  const name = str(a.profile?.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    image: avatar(a.visuals?.avatarImage?.sources),
    verified: a.profile?.verified === true || a.onPlatformReputationTrait?.verification?.isVerified === true
  };
}

/** `/artist_discography_overview` → release counts. */
export function parseDiscographyCounts(payload: unknown): DiscographyCounts | null {
  const d = obj(obj(obj(obj(payload)?.data)?.artist)?.discography);
  if (!d) return null;
  const albums = num(d.albums?.totalCount);
  const singles = num(d.singles?.totalCount);
  if (albums === null || singles === null) return null;
  return { albums, singles, compilations: num(d.compilations?.totalCount) ?? 0 };
}

/** `/artist_albums` and `/artist_singles` (rooted at `data.artist` or `data.artistUnion`), newest first. */
export function parseReleaseList(payload: unknown): ReleaseSummary[] {
  const data = obj(obj(payload)?.data);
  const discography = obj(obj(data?.artistUnion)?.discography) ?? obj(obj(data?.artist)?.discography);
  if (!discography) return [];
  const out: ReleaseSummary[] = [];
  for (const bucket of ["albums", "singles", "compilations"]) {
    for (const item of arr(obj(discography[bucket])?.items)) {
      const release = graphRelease(arr(obj(obj(item)?.releases)?.items)[0]);
      if (release) out.push(release);
    }
  }
  return out;
}

/** `/artist_appears_on` → releases without dates (fill them with `/albums`). */
export function parseAppearsOn(payload: unknown): ReleaseSummary[] {
  const appears = obj(obj(obj(obj(obj(payload)?.data)?.artist)?.relatedContent)?.appearsOn);
  const out: ReleaseSummary[] = [];
  for (const item of arr(appears?.items)) {
    const release = graphRelease(arr(obj(obj(item)?.releases)?.items)[0]);
    if (release) out.push(release);
  }
  return out;
}

/** `/albums?ids=` (Web API objects) → dates, types and track counts by id. */
export function parseAlbumDates(
  payload: unknown
): Map<string, { date: string | null; precision: ReleasePrecision | null; type: ReleaseType; trackCount: number | null }> {
  const out = new Map<string, { date: string | null; precision: ReleasePrecision | null; type: ReleaseType; trackCount: number | null }>();
  for (const raw of arr(obj(payload)?.albums)) {
    const a = obj(raw);
    if (!a || !ID_RE.test(String(a.id ?? ""))) continue;
    const date = str(a.release_date);
    out.set(String(a.id), {
      date,
      precision: date ? precisionOf(a.release_date_precision) : null,
      type: releaseType(a.album_type),
      trackCount: num(a.total_tracks)
    });
  }
  return out;
}

/**
 * `/artist_overview` → the announced (pre-save) release, best effort: Spotify
 * has shipped it as `preRelease.preReleaseContent` with a `releaseDate`.
 * Anything that doesn't parse is null.
 */
export function parsePreRelease(overviewPayload: unknown): ReleaseSummary | null {
  const a = obj(obj(obj(overviewPayload)?.data)?.artistUnion) ?? obj(obj(obj(overviewPayload)?.data)?.artist);
  const pre = obj(a?.preRelease);
  if (!pre) return null;
  const content = obj(pre.preReleaseContent) ?? pre;
  const release = graphRelease({ ...content, id: content.id ?? idFromUri(content.uri, "album") ?? idFromUri(pre.uri, "album") });
  if (!release) return null;
  const when = str(obj(pre.releaseDate)?.isoString) ?? str(obj(content.releaseDate)?.isoString) ?? release.date;
  return { ...release, date: when, precision: when ? release.precision ?? "DAY" : null };
}

// ----------------------------------------------------------------- rules

export function countsChanged(prev: DiscographyCounts | null | undefined, next: DiscographyCounts): boolean {
  if (!prev) return true;
  return prev.albums !== next.albums || prev.singles !== next.singles || prev.compilations !== next.compilations;
}

/** Dated within the new-release window (future dates count); undated never. */
export function isFresh(release: ReleaseSummary, now: Date): boolean {
  if (!release.date) return false;
  const time = Date.parse(release.date);
  if (!Number.isFinite(time)) return false;
  const windowStart = now.getTime() - NEW_RELEASE_WINDOW_DAYS * DAY_MS;
  switch (release.precision) {
    case "YEAR":
      return new Date(time).getUTCFullYear() === now.getUTCFullYear();
    case "MONTH":
      return time >= windowStart - 31 * DAY_MS;
    default:
      return time >= windowStart;
  }
}

/** Releases not seen before that are fresh. Unseen old ones are catalog noise. */
export function newReleases(known: readonly string[], fetched: readonly ReleaseSummary[], now: Date): ReleaseSummary[] {
  const seen = new Set(known);
  return fetched.filter((release) => !seen.has(release.id) && isFresh(release, now));
}

export function filterAllows(filters: ReleaseFilters, release: ReleaseSummary, kind: ReleaseKind): boolean {
  if (kind === "feature") return filters.features;
  switch (release.type) {
    case "SINGLE":
    case "EP":
      return filters.singles;
    case "COMPILATION":
      return filters.compilations;
    default:
      return filters.albums;
  }
}

const VARIANT_SUFFIX = /\s*[([\-–]\s*(explicit|clean|deluxe( edition| version)?|super deluxe)\s*[)\]]?\s*$/i;

/** Same artist, same day, same title once "(Explicit)", "(Clean)", "- Deluxe" are dropped. */
export function variantKey(release: ReleaseSummary): string {
  const name = release.name.replace(VARIANT_SUFFIX, "").replace(/\s+/g, " ").trim().toLowerCase();
  return `${release.artists[0]?.id ?? ""}|${(release.date ?? "").slice(0, 10)}|${name}`;
}

export function groupVariants(releases: readonly ReleaseSummary[]): { primary: ReleaseSummary; variants: ReleaseSummary[] }[] {
  const groups = new Map<string, { primary: ReleaseSummary; variants: ReleaseSummary[] }>();
  for (const release of releases) {
    const key = variantKey(release);
    const group = groups.get(key);
    if (group) group.variants.push(release);
    else groups.set(key, { primary: release, variants: [] });
  }
  return [...groups.values()];
}

/** `ids` first (newest), then the old list; unique, capped. */
export function mergeKnown(known: readonly string[], ids: readonly string[], cap: number): string[] {
  return [...new Set([...ids, ...known])].slice(0, cap);
}

/** Time between checks of one artist: 30 min, longer once follows outgrow the call budget. */
export function cadenceMs(trackedArtists: number, freshPerMin: number): number {
  const perMin = freshPerMin > 0 ? freshPerMin : 1;
  return Math.max(BASE_CADENCE_MS, Math.round((trackedArtists / perMin) * 60_000));
}

export function backoffMs(failures: number): number {
  return Math.min(MAX_BACKOFF_MS, 2 ** Math.max(0, failures) * 5 * 60_000);
}

export function sanitizeFilters(input: unknown): ReleaseFilters {
  const o = obj(input) ?? {};
  const pick = (key: keyof ReleaseFilters) => (typeof o[key] === "boolean" ? (o[key] as boolean) : DEFAULT_FILTERS[key]);
  return { albums: pick("albums"), singles: pick("singles"), compilations: pick("compilations"), features: pick("features") };
}

// ------------------------------------------------------------ delivery

/** Browsers a user may register for push; the oldest are dropped past this. */
export const MAX_PUSH_SUBSCRIPTIONS = 10;

/**
 * Dedupe key kind for deliveries: a release and a feature are the same
 * music for the listener, so one alert covers both; an announcement
 * (prerelease) and the release itself stay separate.
 */
export function deliveryKind(kind: ReleaseKind): "release" | "prerelease" {
  return kind === "prerelease" ? "prerelease" : "release";
}

const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];

/** Only real browser push services: the bot POSTs to these URLs, so nothing else is accepted. */
export function isPushEndpointAllowed(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}
