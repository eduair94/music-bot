import axios from "axios";
import { fetchChart, parseChartUrl } from "./charts";
import type { PodcastEpisode } from "./podcasts/youtubeEpisode";
import { parsePodcastQuery, PODCAST_PROTOCOL, podcastQuery, sourceProtocolOf } from "./sourceQueries";
import { spotifyData, SPOTIFY_DATA_SITE } from "./spotifyData";
import { isTidalHost, parseTidalArtistName, parseTidalEmbed, parseTidalTrackPage, parseTidalUrl, TIDAL_SHORT_HOST, tidalEmbedUrl } from "./tidal";

const SPOTIFY_SITE_HOST = new URL(SPOTIFY_DATA_SITE).hostname;

/**
 * Spotify, Apple Music, Deezer and Tidal links → songs we can find on YouTube.
 *
 * None of them hand out audio, so we read the real title/artist/duration and
 * cover art and play the matching YouTube upload (services/songMatch.ts picks
 * it on YouTube Music when the song's turn comes). Every song, single or in a
 * collection, becomes a "ytsearch1:" track resolved lazily, so a 100-song
 * album doesn't need 100 searches up front.
 *
 * - Apple Music: discord-player's extractor reads titles from the URL slug
 *   ("bohemian-rhapsody — Apple Music, 0:00"); the iTunes lookup API has the
 *   real data for songs and albums. Public playlists list their tracks
 *   in the Apple Music page instead.
 * - Deezer: api.deezer.com.
 * - Spotify: discord-player's extractor needs an anonymous web token that
 *   Spotify now refuses (403), and our app's client-credentials token gets
 *   403 on playlist tracks (2026 dev-mode limits). Songs and playlists come
 *   from our Spotify data API (trustpilot repo, `/spotify-data`: Web API
 *   shape, every playlist song with its album cover, editorial playlists
 *   too, ~0.6 s per page of 100). The public embed page
 *   (open.spotify.com/embed/...) is the fallback, and the source for albums
 *   and artists: name, artists, duration and cover, first 100 songs, no key
 *   needed.
 * - Tidal: its public pages and embed player (services/tidal.ts).
 *
 * An artist link plays the artist's most played songs (ARTIST_TOP_SONGS):
 * Spotify's from its embed page, Deezer's from its API, and Apple Music's
 * and Tidal's, which publish no such list without a key, from Deezer's list
 * for the artist of that name.
 */
export interface BridgedSong {
  title: string;
  artist: string;
  durationSec: number | null;
  /** The song's own cover; null when only the collection's is known (filled in from the YouTube Music match). */
  thumbnail: string | null;
}

/**
 * Why a bridged link gives nothing, when the service itself says so:
 * `spotifyPrivate` = Spotify answers "not found" for a playlist, which is
 * what it shows anyone but the owner of a private (or deleted) playlist.
 * `spotifyPersonal` = a page Spotify makes for one listener (Liked Songs, a
 * Daily Mix): nobody can make it public, only copy its songs.
 * (`spotifyPodcast`, an episode found nowhere else, is refused by the player: services/discordPlayer.)
 */
export type BridgeRefusal = "spotifyPrivate" | "spotifyPersonal";

export type BridgeResult =
  | { kind: "song"; song: BridgedSong; query: string }
  | { kind: "collection"; title: string; url: string; thumbnail: string | null; songs: BridgedSong[]; type?: "album" | "playlist" }
  | { kind: "refused"; reason: BridgeRefusal };

export type BridgeService = "spotify" | "apple" | "deezer" | "tidal";

/** Songs an artist link queues: the artist's most played. */
export const ARTIST_TOP_SONGS = 10;

const http = axios.create({ timeout: 8000, headers: { "User-Agent": "Mozilla/5.0 (BypassMusicBot)" } });

export function searchQueryFor(song: BridgedSong): string {
  return `${song.artist} - ${song.title}`.trim();
}

/** yt-dlp "URL" that streams the first YouTube result for a song. */
export function ytSearchUrl(song: BridgedSong): string {
  return `ytsearch1:${searchQueryFor(song)} audio`;
}

/** iTunes artwork URLs carry their size ("…/100x100bb.jpg"); ask for 600 px. */
export function appleArt(url: string | undefined | null): string | null {
  return url ? url.replace(/\/\d+x\d+bb\./, "/600x600bb.") : null;
}

function playlistArt(template: unknown): string | null {
  if (typeof template !== "string" || !/^https:\/\/[\w.-]+\.mzstatic\.com\//i.test(template)) return null;
  return template.replace("{w}", "600").replace("{h}", "600").replace("{f}", "jpg");
}

/** Apple now puts the playlist in page sections, not seoData.ogSongs. */
async function applePlaylist(country: string, id: string, limit: number): Promise<BridgeResult | null> {
  const url = `https://music.apple.com/${country}/playlist/${id}`;
  const { data: html } = await http.get<string>(url, { maxContentLength: 6_000_000 });
  const raw = html.match(/<script\b[^>]*\bid="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!raw) return null;
  const sections = JSON.parse(raw)?.data?.[0]?.data?.sections;
  if (!Array.isArray(sections)) return null;
  const header = sections.find(s => s?.itemKind === "containerDetailHeaderLockup")?.items?.[0];
  if (header?.contentDescriptor?.kind !== "playlist" || header.contentDescriptor.identifiers?.storeAdamID !== id) return null;
  const tracks = sections.find(s => s?.itemKind === "trackLockup")?.items;
  if (!Array.isArray(tracks)) return null;
  const songs: BridgedSong[] = [];
  for (const track of tracks) {
    if (songs.length >= limit) break;
    if (track?.isDisabled || track?.contentDescriptor?.kind !== "song") continue;
    if (typeof track.title !== "string" || !track.title.trim() || typeof track.artistName !== "string" || !track.artistName.trim()) continue;
    songs.push({
      title: track.title,
      artist: track.artistName,
      durationSec: Number.isFinite(track.duration) && track.duration > 0 ? Math.round(track.duration / 1000) : null,
      thumbnail: playlistArt(track.artwork?.dictionary?.url)
    });
  }
  if (!songs.length) return null;
  return {
    kind: "collection", type: "playlist", url, songs,
    title: typeof header.title === "string" && header.title ? header.title : "Apple Music playlist",
    thumbnail: playlistArt(header.artwork?.dictionary?.url)
  };
}

async function appleMusic(url: URL, limit: number): Promise<BridgeResult | null> {
  const country = url.pathname.split("/")[1]?.length === 2 ? url.pathname.split("/")[1] : "us";
  const songId = url.searchParams.get("i") ?? (url.pathname.includes("/song/") ? url.pathname.split("/").pop() : null);

  if (songId && /^\d+$/.test(songId)) {
    const { data } = await http.get("https://itunes.apple.com/lookup", { params: { id: songId, country } });
    const r = data?.results?.[0];
    if (!r?.trackName) return null;
    const song = {
      title: r.trackName,
      artist: r.artistName,
      durationSec: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : null,
      thumbnail: appleArt(r.artworkUrl100)
    };
    return { kind: "song", song, query: searchQueryFor(song) };
  }

  const playlist = url.pathname.match(/^\/(?:([a-z]{2})\/)?playlist\/(?:[^/]+\/)?(pl\.[\w-]+)\/?$/i);
  if (playlist) return applePlaylist(playlist[1] ?? "us", playlist[2], limit);

  const albumId = url.pathname.includes("/album/") ? url.pathname.split("/").pop() : null;
  if (albumId && /^\d+$/.test(albumId)) {
    const { data } = await http.get("https://itunes.apple.com/lookup", {
      params: { id: albumId, country, entity: "song", limit: Math.min(200, limit) }
    });
    const results: any[] = data?.results ?? [];
    const album = results.find((r) => r.wrapperType === "collection");
    const songs = results
      .filter((r) => r.wrapperType === "track" && r.trackName)
      .slice(0, limit)
      .map((r) => ({
        title: r.trackName,
        artist: r.artistName,
        durationSec: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : null,
        thumbnail: appleArt(r.artworkUrl100)
      }));
    if (!songs.length) return null;
    return { kind: "collection", title: album?.collectionName ?? "Apple Music album", url: url.toString(), thumbnail: appleArt(album?.artworkUrl100), songs, type: "album" };
  }

  const artistId = url.pathname.includes("/artist/") ? url.pathname.split("/").pop() : null;
  if (artistId && /^\d+$/.test(artistId)) {
    const { data } = await http.get("https://itunes.apple.com/lookup", { params: { id: artistId, country } });
    const name = data?.results?.[0]?.artistName;
    return typeof name === "string" && name ? deezerArtistTopByName(name, url.toString(), limit) : null;
  }
  return null;
}

async function deezer(url: URL, limit: number): Promise<BridgeResult | null> {
  // Short links (link.deezer.com / deezer.page.link) redirect to the real one.
  if (!url.hostname.endsWith("deezer.com") || url.hostname.startsWith("link.")) {
    const target = await followShortLink(url);
    return target ? deezer(target, limit) : null;
  }

  const match = url.pathname.match(/\/(track|album|playlist|artist)\/(\d+)/);
  if (!match) return null;
  const [, type, id] = match;

  if (type === "artist") return deezerArtistTop(id, url.toString(), limit);
  if (type === "track") {
    const { data } = await http.get(`https://api.deezer.com/track/${id}`);
    if (!data?.title) return null;
    const song = deezerSong(data);
    return { kind: "song", song, query: searchQueryFor(song) };
  }

  const { data } = await http.get(`https://api.deezer.com/${type}/${id}`);
  if (!data?.title) return null;
  let tracks: any[] = data.tracks?.data ?? [];
  // Collections list 25–50 songs inline; page through the rest up to the limit.
  let next: string | undefined = data.tracks?.next;
  while (next && tracks.length < limit) {
    const page = await http.get(next);
    tracks = tracks.concat(page.data?.data ?? []);
    next = page.data?.next;
  }
  const songs = tracks.filter((t) => t?.title && t.readable !== false).slice(0, limit).map(deezerSong);
  if (!songs.length) return null;
  return {
    kind: "collection",
    title: data.title,
    url: data.link ?? url.toString(),
    thumbnail: data.picture_big ?? data.cover_big ?? data.picture_medium ?? data.cover_medium ?? null,
    songs,
    type: type === "album" ? "album" : "playlist"
  };
}

/** A Deezer API track object → song. */
function deezerSong(t: any): BridgedSong {
  return {
    title: t.title,
    artist: t.artist?.name ?? "",
    durationSec: typeof t.duration === "number" ? t.duration : null,
    thumbnail: t.album?.cover_big ?? t.album?.cover_medium ?? null
  };
}

/** A Deezer artist's most played songs (keyless: api.deezer.com/artist/<id>/top). */
async function deezerArtistTop(id: string | number, url: string, limit: number): Promise<BridgeResult | null> {
  const count = Math.max(1, Math.min(ARTIST_TOP_SONGS, limit));
  const [{ data: artist }, { data: top }] = await Promise.all([
    http.get(`https://api.deezer.com/artist/${id}`),
    http.get(`https://api.deezer.com/artist/${id}/top`, { params: { limit: count } })
  ]);
  if (!artist?.name) return null;
  const songs = ((top?.data ?? []) as any[]).filter((t) => t?.title && t.readable !== false).slice(0, count).map(deezerSong);
  if (!songs.length) return null;
  return { kind: "collection", title: artist.name, url, thumbnail: artist.picture_big ?? artist.picture_medium ?? null, songs, type: "playlist" };
}

/** An artist name compared across services: case, accents and punctuation aside. */
export function artistKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * The most played songs of the artist called `name`, from Deezer (for
 * services whose artist pages list none without a key). Only an artist of
 * that very name counts: another artist's songs would be worse than none.
 */
async function deezerArtistTopByName(name: string, url: string, limit: number): Promise<BridgeResult | null> {
  const { data } = await http.get("https://api.deezer.com/search/artist", { params: { q: name, limit: 10 } });
  const wanted = artistKey(name);
  const artist = ((data?.data ?? []) as any[]).find((a) => artistKey(String(a?.name ?? "")) === wanted);
  return artist?.id ? deezerArtistTop(artist.id, url, limit) : null;
}

type SpotifyType = "track" | "album" | "playlist" | "artist";

/** open.spotify.com/(intl-xx/)(track|album|playlist|artist)/<id>; null for other paths. */
export function parseSpotifyUrl(url: URL): { type: SpotifyType; id: string } | null {
  if (url.hostname !== "open.spotify.com") return null;
  const match = url.pathname.match(/^\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|playlist|artist)\/([A-Za-z0-9]{10,40})/i);
  return match ? { type: match[1].toLowerCase() as SpotifyType, id: match[2] } : null;
}

/** Largest image of an embed entity (visualIdentity.image or coverArt.sources). */
function spotifyImage(entity: any): string | null {
  const images: Array<{ url?: string; maxWidth?: number; width?: number }> = [
    ...(entity?.visualIdentity?.image ?? []),
    ...(entity?.coverArt?.sources ?? [])
  ].filter((i) => i?.url);
  if (!images.length) return null;
  images.sort((a, b) => (b.maxWidth ?? b.width ?? 0) - (a.maxWidth ?? a.width ?? 0));
  return images[0].url ?? null;
}

/** The page data of an open.spotify.com/embed page: { type, name, artists?, trackList?, ... }. */
function spotifyEmbedProps(html: string): any | null {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) return null;
  try {
    return JSON.parse(match[1])?.props?.pageProps ?? null;
  } catch {
    return null;
  }
}

export function parseSpotifyEmbed(html: string): any | null {
  return spotifyEmbedProps(html)?.state?.data?.entity ?? null;
}

/** The embed page says Spotify has no such entity to show (its own "not found" page, status 404). */
function spotifyEmbedNotFound(html: string): boolean {
  const props = spotifyEmbedProps(html);
  return Boolean(props) && !props.state?.data?.entity && Number(props.status) === 404;
}

/** An embed page's entity → songs; an artist's page lists their most played (ARTIST_TOP_SONGS). */
export function spotifyEntityToBridge(entity: any, type: SpotifyType, url: string, limit: number): BridgeResult | null {
  if (!entity) return null;
  const cover = spotifyImage(entity);
  if (type === "track") {
    const title = entity.name ?? entity.title;
    if (!title) return null;
    const artists: string[] = (entity.artists ?? []).map((a: any) => a?.name).filter(Boolean);
    const song: BridgedSong = {
      title,
      artist: artists.join(", "),
      durationSec: typeof entity.duration === "number" && entity.duration > 0 ? Math.round(entity.duration / 1000) : null,
      thumbnail: cover
    };
    return { kind: "song", song, query: searchQueryFor(song) };
  }
  const songs: BridgedSong[] = (entity.trackList ?? [])
    .filter((t: any) => t?.title && t.isPlayable !== false)
    .slice(0, type === "artist" ? Math.min(limit, ARTIST_TOP_SONGS) : limit)
    .map((t: any) => ({
      title: t.title,
      artist: t.subtitle ?? "",
      durationSec: typeof t.duration === "number" && t.duration > 0 ? Math.round(t.duration / 1000) : null,
      // Album songs share the album cover; playlist songs get theirs from the YouTube Music match.
      thumbnail: type === "album" ? cover : null
    }));
  if (!songs.length) return null;
  return { kind: "collection", title: entity.name ?? entity.title ?? "Spotify", url, thumbnail: cover, songs, type: type === "album" ? "album" : "playlist" };
}

const SPOTIFY_PAGE = 100;

function largestImage(images: Array<{ url?: string; width?: number | null }> | undefined): string | null {
  const list = (images ?? []).filter((i) => i?.url);
  if (!list.length) return null;
  return [...list].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url ?? null;
}

/** A Web API track object → song (null for local files and unplayable entries). */
export function spotifyApiTrackToSong(t: any): BridgedSong | null {
  if (!t?.name || t.is_local || t.is_playable === false) return null;
  return {
    title: t.name,
    artist: (t.artists ?? []).map((a: any) => a?.name).filter(Boolean).join(", "),
    durationSec: typeof t.duration_ms === "number" && t.duration_ms > 0 ? Math.round(t.duration_ms / 1000) : null,
    thumbnail: largestImage(t.album?.images)
  };
}

async function spotifyFromDataApi(type: SpotifyType, id: string, url: string, limit: number): Promise<BridgeResult | null> {
  if (type === "track") {
    const data = await spotifyData(`tracks/${id}`);
    const song = spotifyApiTrackToSong(data);
    return song ? { kind: "song", song, query: searchQueryFor(song) } : null;
  }
  if (type !== "playlist") return null;
  const page = (offset: number) =>
    spotifyData("playlist_tracks", { id, limit: SPOTIFY_PAGE, offset }, 15000);
  const [meta, first] = await Promise.all([
    spotifyData("playlist", { id }, 15000).catch(() => null),
    page(0)
  ]);
  const total = Math.min(limit, Number(first?.total) || 0);
  const offsets: number[] = [];
  for (let offset = SPOTIFY_PAGE; offset < total; offset += SPOTIFY_PAGE) offsets.push(offset);
  const rest = await Promise.all(offsets.map((o) => page(o).catch(() => null)));
  const items: any[] = [first, ...rest].flatMap((p) => p?.items ?? []);
  const songs = items
    .map((item) => spotifyApiTrackToSong(item?.track))
    .filter((song): song is BridgedSong => song !== null)
    .slice(0, limit);
  if (!songs.length) return null;
  return {
    kind: "collection",
    title: meta?.name ?? "Spotify playlist",
    url,
    thumbnail: largestImage(meta?.images) ?? songs[0].thumbnail,
    songs,
    type: "playlist"
  };
}

/** open.spotify.com/(intl-xx/)(episode|show)/<id>: a podcast, which Spotify has no songs for. */
export function parseSpotifyPodcastUrl(text: string): { type: "episode" | "show"; id: string } | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.hostname !== "open.spotify.com") return null;
  const match = url.pathname.match(/^\/(?:intl-[a-z-]+\/)?(?:embed\/)?(episode|show)\/([A-Za-z0-9]{10,40})/i);
  return match ? { type: match[1].toLowerCase() as "episode" | "show", id: match[2] } : null;
}

const SPOTIFY_SHORT_LINK = /^https?:\/\/spotify\.link\/[A-Za-z0-9]+/i;

const text = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** What a Spotify podcast link stands for. */
export interface SpotifyPodcast {
  /** Plays it from the show's own RSS feed (services/podcasts). */
  query: string;
  /** The episode as Spotify names it (a show link: its latest), to look for elsewhere; null when the page does not say. */
  episode: PodcastEpisode | null;
}

/**
 * A Spotify podcast link (an episode or a show, or a spotify.link short link
 * to one: a short link to a song costs one extra redirect), pasted into /play or as
 * /podcast's show, → the podcast query that plays it from the show's own RSS
 * feed (services/podcasts): Spotify streams no podcast audio to anyone else,
 * but nearly every show also publishes its feed. The embed page names the
 * episode and its show (a show's page shows its latest episode). Null for
 * any other text, or when Spotify does not say; the query then goes on as it was.
 */
export async function spotifyPodcast(query: string): Promise<SpotifyPodcast | null> {
  let link = query.trim();
  let more = 0;
  let episode: string | undefined;
  if (sourceProtocolOf(link) === PODCAST_PROTOCOL) {
    const asked = parsePodcastQuery(link);
    if (!asked) return null;
    ({ show: link, episode, more = 0 } = asked);
  }
  if (!parseSpotifyPodcastUrl(link) && !SPOTIFY_SHORT_LINK.test(link)) return null;
  try {
    // The app's Share button gives spotify.link short links; only where one points says whether it is a podcast.
    const target = SPOTIFY_SHORT_LINK.test(link) ? await followShortLink(new URL(link)) : null;
    const parsed = parseSpotifyPodcastUrl(target ? target.toString() : link);
    if (!parsed) return null;
    const { data } = await http.get(`https://open.spotify.com/embed/${parsed.type}/${parsed.id}`, { responseType: "text" });
    const entity = parseSpotifyEmbed(String(data));
    const show = text(entity?.type === "show" ? entity?.name : entity?.subtitle);
    // An episode link names its episode; a show link plays the latest (or the one /podcast picked).
    const wanted = parsed.type === "episode" ? text(entity?.title ?? entity?.name) : episode;
    if (!show || (parsed.type === "episode" && !wanted)) return null;
    console.log(`[LinkBridge] Spotify ${parsed.type} → podcast feed of "${show}"${wanted ? `: "${wanted}"` : ""}`);
    // A show's page names its latest episode: that tells which show of that name it is.
    const latest = text(entity?.type === "show" ? "" : entity?.title ?? entity?.name);
    const title = parsed.type === "show" && episode ? "" : latest;
    const durationSec = typeof entity?.duration === "number" && entity.duration > 0 ? Math.round(entity.duration / 1000) : null;
    return { query: podcastQuery({ show, episode: wanted, more, named: true, known: latest }), episode: title ? { title, show, durationSec } : null };
  } catch (error) {
    console.warn(`[LinkBridge] Spotify podcast lookup failed for ${link}:`, (error as Error)?.message ?? error);
    return null;
  }
}

/** Ids of the playlists Spotify itself makes: its editors' are public, a listener's own mixes answer "not found". */
const SPOTIFY_MADE_PLAYLIST = /^37i9dQZF1/;
/** open.spotify.com/(intl-xx/)collection/…: the listener's own library (Liked Songs). */
const SPOTIFY_LIBRARY_PATH = /^\/(?:intl-[a-z-]+\/)?collection(?:\/|$)/i;

/** open.spotify.com/search/<words>(/<tab>) → the words; null for any other text. */
export function spotifySearchWords(text: string): string | null {
  try {
    const url = new URL(text.trim());
    if (url.hostname !== "open.spotify.com") return null;
    const words = /^\/(?:intl-[a-z-]+\/)?search\/([^/]+)/i.exec(url.pathname)?.[1];
    return words ? decodeURIComponent(words).trim() || null : null;
  } catch {
    return null;
  }
}

async function spotify(url: URL, limit: number): Promise<BridgeResult | null> {
  // Our API's site: charts, and track/album stat pages (same ids as open.spotify.com).
  if (url.hostname === SPOTIFY_SITE_HOST) {
    const chart = parseChartUrl(url);
    if (chart) return fetchChart(chart.market, chart.kind, chart.size, limit);
    const page = url.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(tracks|albums)\/([A-Za-z0-9]{10,40})/i);
    if (!page) return null;
    return spotify(new URL(`https://open.spotify.com/${page[1].toLowerCase().replace(/s$/, "")}/${page[2]}`), limit);
  }
  // spotify.link short links redirect to open.spotify.com.
  if (url.hostname === "spotify.link") {
    const target = await followShortLink(url);
    return target ? spotify(target, limit) : null;
  }
  if (SPOTIFY_LIBRARY_PATH.test(url.pathname)) return { kind: "refused", reason: "spotifyPersonal" };
  const parsed = parseSpotifyUrl(url);
  if (!parsed) return null;
  const canonical = `https://open.spotify.com/${parsed.type}/${parsed.id}`;
  try {
    const viaApi = await spotifyFromDataApi(parsed.type, parsed.id, canonical, limit);
    if (viaApi) return viaApi;
  } catch (error) {
    console.warn(`[LinkBridge] Spotify data API failed for ${canonical}, using the embed page:`, (error as Error)?.message ?? error);
  }
  const { data } = await http.get(`https://open.spotify.com/embed/${parsed.type}/${parsed.id}`, { responseType: "text" });
  const html = String(data);
  // A playlist Spotify will not show is private (or deleted): say so instead of "nothing found".
  if (parsed.type === "playlist" && spotifyEmbedNotFound(html)) {
    return { kind: "refused", reason: SPOTIFY_MADE_PLAYLIST.test(parsed.id) ? "spotifyPersonal" : "spotifyPrivate" };
  }
  return spotifyEntityToBridge(parseSpotifyEmbed(html), parsed.type, canonical, limit);
}

/** Follow a short link (spotify.link, deezer.page.link, tidal.link) to where it points; null when it goes nowhere. */
async function followShortLink(url: URL): Promise<URL | null> {
  const res = await http.get(url.toString(), { maxRedirects: 5, validateStatus: () => true });
  const finalUrl = res.request?.res?.responseUrl as string | undefined;
  return finalUrl && finalUrl !== url.toString() ? new URL(finalUrl) : null;
}

async function tidal(url: URL, limit: number): Promise<BridgeResult | null> {
  if (url.hostname.toLowerCase() === TIDAL_SHORT_HOST) {
    const target = await followShortLink(url);
    return target && parseTidalUrl(target) ? tidal(target, limit) : null;
  }
  const link = parseTidalUrl(url);
  if (!link) return null;
  const page = async (address: string): Promise<string> => String((await http.get(address, { responseType: "text" })).data);

  if (link.type === "track") {
    const song = parseTidalTrackPage(await page(link.url));
    return song ? { kind: "song", song, query: searchQueryFor(song) } : null;
  }
  if (link.type === "artist") {
    const name = parseTidalArtistName(await page(link.url));
    return name ? deezerArtistTopByName(name, link.url, limit) : null;
  }
  const embed = tidalEmbedUrl(link);
  // Mixes and videos: no public page lists them (see services/tidal.ts).
  if (!embed) return null;
  const collection = parseTidalEmbed(await page(embed));
  if (!collection) return null;
  return {
    kind: "collection",
    title: collection.title,
    url: link.url,
    thumbnail: collection.thumbnail,
    songs: collection.songs.slice(0, limit),
    type: link.type === "album" ? "album" : "playlist"
  };
}

/**
 * Why a link of a service we bridge cannot be played at all (before asking
 * anyone): a Tidal mix or video, which no public page lists. Null otherwise.
 */
export function unplayableBridgeLink(query: string): "tidalMix" | null {
  let url: URL;
  try {
    url = new URL(query);
  } catch {
    return null;
  }
  const link = parseTidalUrl(url);
  return link && (link.type === "mix" || link.type === "video") ? "tidalMix" : null;
}

/** Which service a link belongs to, when we bridge it. */
export function bridgeServiceOf(query: string): BridgeService | null {
  let host: string;
  try {
    host = new URL(query).hostname;
  } catch {
    return null;
  }
  if (host === "open.spotify.com" || host === "spotify.link" || host === SPOTIFY_SITE_HOST) return "spotify";
  if (host === "music.apple.com" || host === "itunes.apple.com") return "apple";
  if (/(^|\.)deezer\.(com|page\.link)$/.test(host) || host === "deezer.page.link") return "deezer";
  if (isTidalHost(host)) return "tidal";
  return null;
}

/**
 * Bridge a Spotify / Apple Music / Deezer / Tidal link; null for anything
 * else (or on failure), `refused` when the service says why it has nothing.
 */
export async function bridgeLink(query: string, limit = 100): Promise<BridgeResult | null> {
  let url: URL;
  try {
    url = new URL(query);
  } catch {
    return null;
  }
  try {
    const service = bridgeServiceOf(query);
    if (service === "spotify") return await spotify(url, limit);
    if (service === "apple") return await appleMusic(url, limit);
    if (service === "deezer") return await deezer(url, limit);
    if (service === "tidal") return await tidal(url, limit);
  } catch (error) {
    console.warn(`[LinkBridge] ${url.hostname} lookup failed:`, (error as Error)?.message ?? error);
  }
  return null;
}
