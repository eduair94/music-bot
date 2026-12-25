/**
 * YouTube URL normalisation.
 *
 * discord-player's QueryResolver rebuilds YouTube links as
 *   `https://www.youtube.com/${searchParams.size === 1 ? "playlist" : "watch"}${search}`
 * so ANY extra query parameter on a playlist link turns it into a /watch URL
 * with no `v` — an invalid page that resolves to nothing ("No results found").
 * Share links from YouTube Music always carry `&si=…`, which is why they all
 * failed; plain youtube.com playlist links with `&si=` failed the same way.
 *
 * It also only knows /watch, /shorts and /embed as videos, so the links of
 * a stream's Share button (/live/<id>) and of an embedded player found nothing.
 * Neither did an uploader's own page of a video (studio.youtube.com/video/<id>/edit).
 *
 * Normalising here keeps the fix in our code rather than patching the library.
 */

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "gaming.youtube.com",
  "studio.youtube.com",
  "youtubekids.com",
  "www.youtubekids.com",
  "youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/** Parameters that affect playback; everything else is share/tracking noise. */
const PLAYBACK_PARAMS = new Set(["v", "list", "index", "t", "start"]);

/** Paths that name a video. "/embed/videoseries?list=…" is an embedded playlist, not one. */
const VIDEO_PATH = /^\/(?:(?:live|embed|shorts|v|e|watch)\/(?!videoseries)([\w-]{11})\/?|video\/([\w-]{11})(?:\/.*)?)$/;

/**
 * Rewrite a YouTube/YouTube Music link into the plain form discord-player
 * resolves correctly; a link to YouTube's search page becomes the words
 * searched for, and one that wraps another link becomes that link.  Non-YouTube queries and free-text searches are returned
 * untouched.
 */
export function normalizeYouTubeQuery(query: string): string {
  let url: URL;
  try {
    url = new URL(query);
  } catch {
    return query; // search terms, file paths, anything not a URL
  }

  if (!YOUTUBE_HOSTS.has(url.host.toLowerCase())) return query;

  const words = searchedWords(url);
  if (words) return words;

  const wrapped = wrappedLink(url);
  if (wrapped) return normalizeYouTubeQuery(wrapped);

  // youtu.be/<id> carries the video id in the path, and so do /live, /embed, /shorts…
  const path = VIDEO_PATH.exec(url.pathname);
  const id = url.host.toLowerCase() === "youtu.be" ? url.pathname.slice(1).split("/")[0] : path?.[1] ?? path?.[2];
  if (id) {
    url.pathname = "/watch";
    url.searchParams.set("v", id);
  }

  // music.youtube.com/browse/VL<list> is that playlist's page.
  const browsed = /^\/browse\/VL([\w-]+)$/.exec(url.pathname)?.[1];
  if (browsed) url.searchParams.set("list", browsed);

  url.protocol = "https:";
  url.host = "www.youtube.com";

  for (const key of [...url.searchParams.keys()]) {
    if (!PLAYBACK_PARAMS.has(key)) url.searchParams.delete(key);
  }

  // A list without a video is a playlist page, whatever path the share link
  // used.  It must end up with exactly one parameter, or QueryResolver will
  // rebuild it as /watch and lose the playlist.
  const list = url.searchParams.get("list");
  if (list && !url.searchParams.has("v")) {
    url.pathname = "/playlist";
    url.search = "";
    url.searchParams.set("list", list);
  }

  return url.toString();
}

/**
 * The link inside one of YouTube's own wrappers: /attribution_link?u=/watch…
 * (its apps' old Share button) and /redirect?q=… (a link in a description).
 * Never another wrapper, so a crafted chain of them ends here.
 */
function wrappedLink(url: URL): string | null {
  const param = url.pathname === "/attribution_link" ? "u" : url.pathname === "/redirect" ? "q" : null;
  const target = param && url.searchParams.get(param);
  if (!target || !URL.canParse(target, "https://www.youtube.com")) return null;
  const inner = new URL(target, "https://www.youtube.com");
  if (!/^https?:$/.test(inner.protocol) || /^\/(attribution_link|redirect)$/.test(inner.pathname)) return null;
  return inner.toString();
}

/** What a link to YouTube's (or YouTube Music's) search page searches for. */
function searchedWords(url: URL): string | null {
  const param = url.pathname === "/results" ? "search_query" : url.pathname === "/search" ? "q" : null;
  return (param && url.searchParams.get(param)?.trim()) || null;
}
