/**
 * The play queries of internet radio stations and podcast episodes.
 *
 * A station or an episode is asked for like any song: a string handed to the
 * play pipeline (utils/playFlow.ts), which a fleet instance, the history, a
 * saved collection or a resumed session can hand back later. The player
 * service sends such a query to its own extractor (services/stations/
 * extractor.ts, services/podcasts/extractor.ts), so nothing else searches for it.
 *
 *   bypass-station:id=<radio-browser station uuid>
 *   bypass-station:name=<words>[&country=<code or name>][&tag=<genre>]
 *   bypass-podcast:show=<iTunes collection id or words>[&episode=<key or words>][&more=<n>]
 *
 * The prefixes are no discord-player protocols (it routes `^\w+:` queries to
 * the extractor that claims the word, so "station: wanna get away" typed into
 * /play would never reach YouTube) and no song text starts with them.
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
  /** Only stations with this tag (genre). */
  tag?: string;
}

export interface PodcastQuery {
  /** An iTunes collection id, or words to search shows for (the first match). */
  show: string;
  /** An episode key (`episodeKey`), or words to find in episode titles. None: the latest episode. */
  episode?: string;
  /** Episodes to queue after it (see `followingEpisodes`). */
  more?: number;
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
  return encode(STATION_PROTOCOL, { name: clean(query.name), country: clean(query.country), tag: clean(query.tag) });
}

/** What a station query asks for, or null when it names nothing. Takes it with or without its prefix. */
export function parseStationQuery(text: string): StationQuery | null {
  const params = new URLSearchParams(body(text, STATION_PROTOCOL));
  const id = clean(params.get("id"));
  if (id) return isRadioBrowserId(id) ? { id: id.toLowerCase() } : null;
  const query: StationQuery = { name: clean(params.get("name")), country: clean(params.get("country")), tag: clean(params.get("tag")) };
  return query.name || query.country || query.tag ? query : null;
}

/** The play query for a podcast episode (the latest one when `episode` is left out). */
export function podcastQuery(query: PodcastQuery): string {
  const more = Math.min(MAX_MORE_EPISODES, Math.max(0, Math.floor(query.more ?? 0)));
  return encode(PODCAST_PROTOCOL, { show: clean(query.show), episode: clean(query.episode), more: more || undefined });
}

/** What a podcast query asks for, or null without a show. Takes it with or without its prefix. */
export function parsePodcastQuery(text: string): PodcastQuery | null {
  const params = new URLSearchParams(body(text, PODCAST_PROTOCOL));
  const show = clean(params.get("show"));
  if (!show) return null;
  const more = Math.min(MAX_MORE_EPISODES, Math.max(0, Math.floor(Number(params.get("more")) || 0)));
  return { show, episode: clean(params.get("episode")), ...(more ? { more } : {}) };
}

const STATION_QUERY = new RegExp(`^${STATION_PROTOCOL}:(id|name|country|tag)=`, "i");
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

/**
 * The discord-player search engine for a station or podcast query: its own
 * extractor and nothing else. Null for anything else.
 */
export function sourceSearchEngine(text: string | null | undefined): `ext:${string}` | null {
  const protocol = sourceProtocolOf(text);
  return protocol === STATION_PROTOCOL ? `ext:${STATION_EXTRACTOR_ID}` : protocol === PODCAST_PROTOCOL ? `ext:${PODCAST_EXTRACTOR_ID}` : null;
}

/** The query type of the track a station or podcast query plays (what streams it), or null for anything else. */
export function sourceQueryTypeOf(text: string | null | undefined): typeof STATION_QUERY_TYPE | typeof PODCAST_QUERY_TYPE | null {
  const protocol = sourceProtocolOf(text);
  return protocol === STATION_PROTOCOL ? STATION_QUERY_TYPE : protocol === PODCAST_PROTOCOL ? PODCAST_QUERY_TYPE : null;
}

/** Whether `text` is a station or podcast query (a member may type one into /play too). */
export function isSourceQuery(text: string | null | undefined): boolean {
  return sourceProtocolOf(text) !== null;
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
 * unless it is a podcast episode whose feed just did not give one (that is a
 * file of unknown length, not live).
 */
export function isLiveTrack(track: TimedTrack): boolean {
  return !track?.durationMS && !isPodcastTrack(track);
}

/**
 * Whether a track fits a server's song length limit (`maxMs`, 0: none). Live
 * audio does (it is not a song); an episode of unknown length does not, as it
 * could run for hours.
 */
export function fitsLengthLimit(track: TimedTrack, maxMs: number): boolean {
  if (!maxMs) return true;
  if (!track?.durationMS) return isLiveTrack(track);
  return track.durationMS <= maxMs;
}

/** Why none of `tracks` fit a length limit: episodes of unknown length are not "too long", their length is unknown. */
export function lengthRefusal(tracks: TimedTrack[]): "tooLong" | "unknownLength" {
  return tracks.length > 0 && tracks.every((track) => !track?.durationMS && !isLiveTrack(track)) ? "unknownLength" : "tooLong";
}
