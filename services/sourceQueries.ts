import { isDirectLink } from "./musicServices";
import { classifySiteUrl, SITE_EXTRACTOR_ID, SITE_QUERY_TYPE } from "./sites/sites";
import { WEB_AUDIO_EXTRACTOR_ID, WEB_AUDIO_QUERY_TYPE } from "./webAudio/links";

/**
 * The play queries of internet radio stations and podcast episodes, and the
 * links that, like them, only one of Bypass's own extractors plays.
 *
 * A station or an episode is asked for like any song: a string handed to the
 * play pipeline (utils/playFlow.ts), which a fleet instance, the history, a
 * saved collection or a resumed session can hand back later. The player
 * service sends such a query to its own extractor (services/stations/
 * extractor.ts, services/podcasts/extractor.ts), so nothing else searches for it.
 *
 *   bypass-station:id=<radio-browser station uuid>
 *   bypass-station:name=<words>[&country=<code or name>][&state=<region>][&tag=<genre>]
 *   bypass-station:random=1[&country=…][&state=…][&tag=…]   (a random station)
 *   bypass-podcast:show=<iTunes collection id or words>[&episode=<key or words>][&more=<n>]
 *
 * The prefixes are no discord-player protocols (it routes `^\w+:` queries to
 * the extractor that claims the word, so "station: wanna get away" typed into
 * /play would never reach YouTube) and no song text starts with them.
 *
 * Links go the same way: a Bandcamp, Vimeo, Twitch, Mixcloud or Newgrounds
 * page to services/sites/extractor.ts, and a direct link (any server that is
 * no music service: an audio file, a radio stream, an M3U / PLS playlist) to
 * services/webAudio/extractor.ts. `sourceSearchEngine` / `sourceQueryTypeOf`
 * tell the player, a saved collection and a resumed session which.
 *
 * Pure: no player, no network.
 */

export const STATION_PROTOCOL = "bypass-station";
export const PODCAST_PROTOCOL = "bypass-podcast";

/**
 * The discord-player query types of the tracks those extractors build. No
 * other extractor validates them, so a track's stream always comes from the
 * extractor that made it (discord-player picks the streaming extractor by
 * `validate(track.url, track.queryType)`).
 */
export const STATION_QUERY_TYPE = "bypassStation";
export const PODCAST_QUERY_TYPE = "bypassPodcast";

/** The extractors that play them (services/stations/extractor.ts, services/podcasts/extractor.ts). */
export const STATION_EXTRACTOR_ID = "com.bypass.stations";
export const PODCAST_EXTRACTOR_ID = "com.bypass.podcasts";

/** Most episodes one request may queue after the one asked for (`/podcast more:`). */
export const MAX_MORE_EPISODES = 10;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StationQuery {
  /** A radio-browser station uuid: that station. */
  id?: string;
  /** Words to search station names for (the most listened match plays). */
  name?: string;
  /** Only stations of this country (ISO code or English name). */
  country?: string;
  /** Only stations of this state or region (as the directory names it). */
  state?: string;
  /** Only stations with this tag (genre). */
  tag?: string;
  /** Any matching station at random instead of the most listened (with or without words). */
  random?: boolean;
}

export interface PodcastQuery {
  /** An iTunes collection id, or words to search shows for (the first match). */
  show: string;
  /** An episode key (`episodeKey`), or words to find in episode titles. None: the latest episode. */
  episode?: string;
  /** Episodes to queue after it (see `followingEpisodes`). */
  more?: number;
  /** `show` is the show's full name (from another service), not words to search: only a show called that will do. */
  named?: boolean;
  /** With `named`: the title of an episode that show has, to tell it from others of that name. */
  known?: string;
}

function clean(value: string | null | undefined): string | undefined {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text || undefined;
}

/** The part after "<protocol>:", or the whole text when discord-player already took the protocol off. */
function body(text: string, protocol: string): string {
  const trimmed = text.trim();
  return trimmed.toLowerCase().startsWith(`${protocol}:`) ? trimmed.slice(protocol.length + 1) : trimmed;
}

function encode(protocol: string, fields: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined && value !== "") params.set(key, String(value));
  return `${protocol}:${params.toString()}`;
}

export function isRadioBrowserId(value: string | null | undefined): boolean {
  return UUID.test((value ?? "").trim());
}

/** The play query for a station (an id wins over a search). */
export function stationQuery(query: StationQuery): string {
  const id = clean(query.id) ?? (isRadioBrowserId(query.name) ? clean(query.name) : undefined);
  if (id) return encode(STATION_PROTOCOL, { id: id.toLowerCase() });
  return encode(STATION_PROTOCOL, {
    name: clean(query.name),
    country: clean(query.country),
    state: clean(query.state),
    tag: clean(query.tag),
    random: query.random ? 1 : undefined
  });
}

/** What a station query asks for, or null when it names nothing. Takes it with or without its prefix. */
export function parseStationQuery(text: string): StationQuery | null {
  const params = new URLSearchParams(body(text, STATION_PROTOCOL));
  const id = clean(params.get("id"));
  if (id) return isRadioBrowserId(id) ? { id: id.toLowerCase() } : null;
  const query: StationQuery = {
    name: clean(params.get("name")),
    country: clean(params.get("country")),
    state: clean(params.get("state")),
    tag: clean(params.get("tag")),
    ...(params.get("random") === "1" ? { random: true } : {})
  };
  return query.name || query.country || query.state || query.tag || query.random ? query : null;
}

/** The play query for a podcast episode (the latest one when `episode` is left out). */
export function podcastQuery(query: PodcastQuery): string {
  const more = Math.min(MAX_MORE_EPISODES, Math.max(0, Math.floor(query.more ?? 0)));
  return encode(PODCAST_PROTOCOL, { show: clean(query.show), episode: clean(query.episode), more: more || undefined, named: query.named ? 1 : undefined, known: clean(query.known) });
}

/** What a podcast query asks for, or null without a show. Takes it with or without its prefix. */
export function parsePodcastQuery(text: string): PodcastQuery | null {
  const params = new URLSearchParams(body(text, PODCAST_PROTOCOL));
  const show = clean(params.get("show"));
  if (!show) return null;
  const more = Math.min(MAX_MORE_EPISODES, Math.max(0, Math.floor(Number(params.get("more")) || 0)));
  const known = clean(params.get("known"));
  return { show, episode: clean(params.get("episode")), ...(more ? { more } : {}), ...(params.get("named") === "1" ? { named: true } : {}), ...(known ? { known } : {}) };
}

const STATION_QUERY = new RegExp(`^${STATION_PROTOCOL}:(id|name|country|state|tag|random)=`, "i");
const PODCAST_QUERY = new RegExp(`^${PODCAST_PROTOCOL}:show=`, "i");

/**
 * Which kind of source `text` asks for, if it is a station or podcast query
 * as built above.
 */
export function sourceProtocolOf(text: string | null | undefined): typeof STATION_PROTOCOL | typeof PODCAST_PROTOCOL | null {
  const trimmed = (text ?? "").trim();
  if (STATION_QUERY.test(trimmed)) return STATION_PROTOCOL;
  if (PODCAST_QUERY.test(trimmed)) return PODCAST_PROTOCOL;
  return null;
}

/** Whether `text` is a station or podcast query (a member may type one into /play too). */
export function isSourceQuery(text: string | null | undefined): boolean {
  return sourceProtocolOf(text) !== null;
}

/** Each own extractor and the query type of the tracks it builds (what streams them). */
const OWN_QUERY_TYPES: Record<string, string> = {
  [STATION_EXTRACTOR_ID]: STATION_QUERY_TYPE,
  [PODCAST_EXTRACTOR_ID]: PODCAST_QUERY_TYPE,
  [SITE_EXTRACTOR_ID]: SITE_QUERY_TYPE,
  [WEB_AUDIO_EXTRACTOR_ID]: WEB_AUDIO_QUERY_TYPE
};

/**
 * The one extractor of Bypass's own that plays `text`: a station or podcast
 * query, a page of a yt-dlp site, or a direct link. Null for searches and
 * for the links of YouTube, SoundCloud and the services matched on YouTube.
 */
export function ownExtractorOf(text: string | null | undefined): string | null {
  const protocol = sourceProtocolOf(text);
  if (protocol === STATION_PROTOCOL) return STATION_EXTRACTOR_ID;
  if (protocol === PODCAST_PROTOCOL) return PODCAST_EXTRACTOR_ID;
  if (classifySiteUrl(text)) return SITE_EXTRACTOR_ID;
  if (isDirectLink(text)) return WEB_AUDIO_EXTRACTOR_ID;
  return null;
}

/** Whether `text` is played by one of Bypass's own extractors (and so kept as it is, never searched for). */
export function hasOwnExtractor(text: string | null | undefined): boolean {
  return ownExtractorOf(text) !== null;
}

/**
 * The discord-player search engine for a query one of Bypass's own
 * extractors plays (`ownExtractorOf`): that extractor and nothing else.
 * Null for anything else.
 */
export function sourceSearchEngine(text: string | null | undefined): `ext:${string}` | null {
  const id = ownExtractorOf(text);
  return id ? `ext:${id}` : null;
}

/** The query type of the track such a query plays (what streams it), or null for anything else. */
export function sourceQueryTypeOf(text: string | null | undefined): string | null {
  const id = ownExtractorOf(text);
  return id ? OWN_QUERY_TYPES[id] : null;
}

type TrackLike = { url?: string | null } | null | undefined;

/** A live radio station (it has no end and nothing to seek to). */
export function isStationTrack(track: TrackLike): boolean {
  return (track?.url ?? "").toLowerCase().startsWith(`${STATION_PROTOCOL}:`);
}

/** A podcast episode. */
export function isPodcastTrack(track: TrackLike): boolean {
  return (track?.url ?? "").toLowerCase().startsWith(`${PODCAST_PROTOCOL}:`);
}

type TimedTrack = { url?: string | null; durationMS?: number | null } | null | undefined;

/**
 * Audio with no end (a station, a live stream): a track with no length,
 * unless its length is just unknown: a podcast episode whose feed did not
 * give one, or a recording of a yt-dlp site not described yet (a Bandcamp
 * album's songs are listed without lengths). A site link is live only when
 * it is a live channel.
 */
export function isLiveTrack(track: TimedTrack): boolean {
  if (track?.durationMS || isPodcastTrack(track)) return false;
  const site = classifySiteUrl(track?.url);
  return site ? site.kind === "live" : true;
}

/**
 * A live stream one of Bypass's own extractors plays (a station, a live
 * Twitch channel, a radio stream link): no end, nothing to seek to, no song
 * to find related music for. A YouTube live video is not counted: YouTube
 * keeps its own seek and autoplay.
 */
export function isLiveStream(track: TimedTrack): boolean {
  return isLiveTrack(track) && hasOwnExtractor(track?.url);
}

/**
 * Whether a track fits a server's song length limit (`maxMs`, 0: none). Live
 * audio does (it is not a song); an episode or recording of unknown length
 * does not, as it could run for hours.
 */
export function fitsLengthLimit(track: TimedTrack, maxMs: number): boolean {
  if (!maxMs) return true;
  if (!track?.durationMS) return isLiveTrack(track);
  return track.durationMS <= maxMs;
}

/** What tracks of unknown length are, for the refusal's wording: podcast episodes, else recordings. */
export function unknownLengthKind(tracks: TimedTrack[]): "episode" | "recording" {
  return tracks.every((track) => !track?.durationMS && isPodcastTrack(track)) ? "episode" : "recording";
}

/** Why none of `tracks` fit a length limit: episodes and recordings of unknown length are not "too long", their length is unknown. */
export function lengthRefusal(tracks: TimedTrack[]): "tooLong" | "unknownLength" {
  return tracks.length > 0 && tracks.every((track) => !track?.durationMS && !isLiveTrack(track)) ? "unknownLength" : "tooLong";
}
