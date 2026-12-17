/**
 * The sites Bypass plays through yt-dlp besides YouTube and SoundCloud:
 * Bandcamp, Vimeo, Twitch, Mixcloud and Newgrounds. This is the one list of
 * them: which hosts, which pages of each, and what a page is (one recording,
 * a list of them, or a live stream). services/sites/extractor.ts plays what
 * this accepts; everything else stays with the other extractors.
 *
 * Only pages yt-dlp plays without signing in are taken, so a link either
 * plays or is answered with why not; anything else on those hosts (an
 * artist's Bandcamp front page, a Vimeo showcase) is not ours.
 *
 * Pure: no player, no network.
 */

export type SiteId = "bandcamp" | "vimeo" | "twitch" | "mixcloud" | "newgrounds";

/**
 * What a link is:
 *  - `item`: one recording (a track, a video, a mix, a clip, a VOD);
 *  - `list`: several (an album, a channel's videos or clips, an uploads page);
 *  - `live`: a stream with no end and nothing to seek to.
 */
export type SiteLinkKind = "item" | "list" | "live";

export interface SiteLink {
  site: SiteId;
  kind: SiteLinkKind;
  /** The link to keep and to hand yt-dlp: tracking parameters dropped, Vimeo's player address. */
  url: string;
}

/** How each site is named to members (brand names, never translated). */
export const SITE_LABELS: Record<SiteId, string> = {
  bandcamp: "Bandcamp",
  vimeo: "Vimeo",
  twitch: "Twitch",
  mixcloud: "Mixcloud",
  newgrounds: "Newgrounds"
};

/** The discord-player query type of the tracks these sites make: only the site extractor streams them. */
export const SITE_QUERY_TYPE = "bypassSite";
/** The extractor that plays them (services/sites/extractor.ts). */
export const SITE_EXTRACTOR_ID = "com.bypass.sites";

type Classifier = (url: URL, path: string[]) => SiteLink | null;

const link = (site: SiteId, kind: SiteLinkKind, url: string): SiteLink => ({ site, kind, url });

/** `https://<host><path>` with no query or fragment. */
const bare = (url: URL): string => `https://${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, "")}`;

const bandcamp: Classifier = (url, path) => {
  // <artist>.bandcamp.com/track/<slug> and /album/<slug>. The artist's front
  // page lists albums, not tracks: not taken.
  if (path.length === 2 && path[0] === "track") return link("bandcamp", "item", bare(url));
  if (path.length === 2 && path[0] === "album") return link("bandcamp", "list", bare(url));
  return null;
};

const vimeo: Classifier = (url, path) => {
  // yt-dlp reads vimeo.com pages only signed in; the embed player of the same
  // video plays without it. An unlisted video keeps its hash (`h`).
  let id: string | undefined;
  let hash = url.searchParams.get("h") ?? undefined;
  if (url.hostname === "player.vimeo.com") {
    if (path[0] === "video" && /^\d+$/.test(path[1] ?? "")) id = path[1];
  } else if (/^\d+$/.test(path[0] ?? "")) {
    id = path[0];
    if (/^[0-9a-f]{6,}$/i.test(path[1] ?? "")) hash = path[1];
  } else if (path[0] === "channels" && /^\d+$/.test(path[2] ?? "")) {
    id = path[2];
  } else if (path[0] === "groups" && path[2] === "videos" && /^\d+$/.test(path[3] ?? "")) {
    id = path[3];
  }
  if (!id) return null;
  return link("vimeo", "item", `https://player.vimeo.com/video/${id}${hash && /^[0-9a-f]+$/i.test(hash) ? `?h=${hash}` : ""}`);
};

/** First path segments of twitch.tv that are pages of the site, not channels. */
const TWITCH_PAGES = new Set(["directory", "downloads", "jobs", "p", "search", "settings", "subscriptions", "turbo", "wallet", "inventory", "drops", "friends", "messages"]);

const twitch: Classifier = (url, path) => {
  if (url.hostname === "clips.twitch.tv") {
    return path.length === 1 && path[0] !== "embed" ? link("twitch", "item", `https://clips.twitch.tv/${path[0]}`) : null;
  }
  const [first, second, third] = path;
  if (!first) return null;
  if (first === "videos" && /^\d+$/.test(second ?? "")) return link("twitch", "item", `https://www.twitch.tv/videos/${second}`);
  if (TWITCH_PAGES.has(first.toLowerCase()) || !/^\w{2,25}$/.test(first)) return null;
  const channel = first.toLowerCase();
  if (second === "clip" && third) return link("twitch", "item", `https://www.twitch.tv/${channel}/clip/${third}`);
  if (second === "video" && /^\d+$/.test(third ?? "")) return link("twitch", "item", `https://www.twitch.tv/videos/${third}`);
  // A channel's lists keep their filters (?filter=archives, ?range=7d): yt-dlp reads them.
  if (path.length === 2 && (second === "videos" || second === "clips")) return link("twitch", "list", `https://www.twitch.tv/${channel}/${second}${url.search}`);
  if (path.length === 1) return link("twitch", "live", `https://www.twitch.tv/${channel}`);
  return null;
};

/** First path segments of mixcloud.com that are pages of the site, not accounts. */
const MIXCLOUD_PAGES = new Set(["discover", "upload", "select", "about", "categories", "search", "settings", "dashboard", "pro", "tag", "notifications", "favorites", "following", "listen-later"]);

const mixcloud: Classifier = (url, path) => {
  const [user, second, third] = path;
  if (!user || MIXCLOUD_PAGES.has(user.toLowerCase())) return null;
  if (user === "live" && second && path.length === 2) return link("mixcloud", "live", `https://www.mixcloud.com/live/${second}/`);
  if (path.length === 1) return link("mixcloud", "list", `https://www.mixcloud.com/${user}/uploads/`);
  if (path.length === 2 && second === "uploads") return link("mixcloud", "list", `https://www.mixcloud.com/${user}/uploads/`);
  if (path.length === 3 && second === "playlists" && third) return link("mixcloud", "list", `https://www.mixcloud.com/${user}/playlists/${third}/`);
  if (path.length === 2 && second && !["favorites", "listens", "stream", "followers", "following", "playlists", "reposts"].includes(second)) {
    return link("mixcloud", "item", `https://www.mixcloud.com/${user}/${second}/`);
  }
  return null;
};

const newgrounds: Classifier = (url, path) => {
  const host = url.hostname.toLowerCase();
  if (host === "www.newgrounds.com" || host === "newgrounds.com") {
    if (path[0] === "audio" && path[1] === "listen" && /^\d+$/.test(path[2] ?? "")) return link("newgrounds", "item", `https://www.newgrounds.com/audio/listen/${path[2]}`);
    if (path[0] === "portal" && path[1] === "view" && /^\d+$/.test(path[2] ?? "")) return link("newgrounds", "item", `https://www.newgrounds.com/portal/view/${path[2]}`);
    if (path[0] === "playlists" && /^\d+$/.test(path[1] ?? "")) return link("newgrounds", "list", bare(url));
    return null;
  }
  // <user>.newgrounds.com/audio and /movies: everything a member uploaded.
  if (path.length === 1 && (path[0] === "audio" || path[0] === "movies")) return link("newgrounds", "list", bare(url));
  return null;
};

const SITES: { site: SiteId; host: RegExp; classify: Classifier }[] = [
  { site: "bandcamp", host: /^[a-z0-9-]+\.bandcamp\.com$/, classify: bandcamp },
  { site: "vimeo", host: /^(www\.|player\.)?vimeo\.com$/, classify: vimeo },
  { site: "twitch", host: /^((www|m|go)\.)?twitch\.tv$|^clips\.twitch\.tv$/, classify: twitch },
  { site: "mixcloud", host: /^((www|m)\.)?mixcloud\.com$/, classify: mixcloud },
  { site: "newgrounds", host: /^([a-z0-9-]+\.)?newgrounds\.com$/, classify: newgrounds }
];

/** The site link `text` is, or null when it is no page of these sites we play. */
export function classifySiteUrl(text: string | null | undefined): SiteLink | null {
  let url: URL;
  try {
    url = new URL((text ?? "").trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  const entry = SITES.find((s) => s.host.test(host));
  if (!entry) return null;
  // The mobile and short hosts of Twitch are the same pages.
  if (entry.site === "twitch" && host !== "clips.twitch.tv") url.hostname = "www.twitch.tv";
  const path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  return entry.classify(url, path);
}

/** Which of these sites `text` links to (any page of it), or null. */
export function siteOfHost(text: string | null | undefined): SiteId | null {
  try {
    const host = new URL((text ?? "").trim()).hostname.toLowerCase();
    return SITES.find((s) => s.host.test(host))?.site ?? null;
  } catch {
    return null;
  }
}

/** Whether `text` is a link the site extractor plays. */
export function isSiteUrl(text: string | null | undefined): boolean {
  return classifySiteUrl(text) !== null;
}

/**
 * A title for a list entry yt-dlp names only by its link (Mixcloud lists
 * give no titles): its last path segment, words capitalised as a sentence.
 */
export function titleFromUrl(text: string): string {
  try {
    const slug = new URL(text).pathname.split("/").filter(Boolean).pop() ?? "";
    const words = decodeURIComponent(slug).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : text;
  } catch {
    return text;
  }
}

/** Why a site link gave nothing to play, from yt-dlp's error line. */
export type SiteRefusal = "offline" | "protected" | "signIn" | "blocked" | "browserCheck" | "unavailable";

/**
 * Sites that refuse every visitor who is not signed in until a browser
 * solves a check: Newgrounds' "NG Guard" (a WebAssembly puzzle, checked
 * 2026-12-17, also with browser impersonation). Their 403 is no passing
 * hiccup, so the reply says so instead of "try again in a few minutes".
 */
const BROWSER_CHECK_SITES: ReadonlySet<SiteId> = new Set(["newgrounds"]);

export function siteRefusalOf(message: string, site?: SiteId): SiteRefusal {
  if (/not currently live|is offline|stream is offline/i.test(message)) return "offline";
  if (/DRM/i.test(message)) return "protected";
  if (/log(ged)?[- ]?in|sign[- ]?in|cookies|account credentials|private|password|subscri/i.test(message)) return "signIn";
  if (/HTTP Error 403|Forbidden|client challenge|captcha|blocked/i.test(message)) {
    return site && BROWSER_CHECK_SITES.has(site) ? "browserCheck" : "blocked";
  }
  return "unavailable";
}
