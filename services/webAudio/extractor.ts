import { BaseExtractor, type ExtractorInfo, type ExtractorSearchContext, type ExtractorStreamable, Playlist, type SearchQueryType, Track } from "discord-player";
import { probeStream, readMetadata } from "mediaplex";
import { Readable } from "stream";
import type { ReadableStream as WebReadableStream } from "stream/web";
import { formatDuration, truncate } from "../../utils/format";
import { safeFetch } from "../../utils/safeFetch";
import { TtlCache } from "../../utils/ttlCache";
import { audioContentProblem, HTTP_AUDIO_USER_AGENT, LIVE_BUFFER_BYTES, liveRateCap, openHttpAudioStream } from "../httpAudioStream";
import { setOnAir } from "../stations/onAir";
import { isPlaylistContentType, WEB_AUDIO_EXTRACTOR_ID, WEB_AUDIO_QUERY_TYPE, webAudioLinkKind, type WebAudioRefusal } from "./links";
import { isHlsPlaylist, MAX_PLAYLIST_FILE_BYTES, nameOfPlaylistFile, parsePlaylistFile, type PlaylistFileEntry } from "./playlistFile";

export interface FileProbe {
  durationSec: number | null;
  title: string | null;
  author: string | null;
}

export interface WebAudioExtractorOptions {
  /** Memory between the download and FFmpeg for a file (as for songs: YTDLP_BUFFER_BYTES). */
  highWaterMark?: number;
  /** For tests: what fetches (default safeFetch: public addresses only). */
  fetch?: typeof fetch;
  /** For tests: how a file's length and tags are read from its first bytes. */
  probe?: (body: Readable) => Promise<FileProbe>;
}

/** Most entries of one playlist file queued (play() then keeps what fits the queue). */
export const WEB_PLAYLIST_LIMIT = 200;
const DEFAULT_BUFFER_BYTES = 8 * 1024 * 1024;
const LOOKUP_TIMEOUT_MS = 10_000;
const PROBE_TIMEOUT_MS = 5_000;
/** How long the reason a link gave nothing is kept for the reply that follows the search. */
const REFUSAL_TTL_MS = 5 * 60_000;

interface WebAudioRaw {
  /** A stream with no end (reconnected when it drops) rather than a file. */
  live: boolean;
  /** A radio's playlist file: the stream addresses it names (the first one plays; the others are the same station's spares). */
  streams?: string[];
  /** kbps the stream says it sends (icy-br), for its rate cap. */
  bitrate?: number;
}

/**
 * What a server's headers say about a stream: Icecast and SHOUTcast send
 * icy-* (or ice-*) headers, which no file server does.
 */
function streamHeadersOf(headers: Headers): { name: string; bitrate: number; live: boolean } {
  const name = (headers.get("icy-name") ?? "").trim();
  const bitrate = Number((headers.get("icy-br") ?? "").split(",")[0]) || 0;
  const live = [...headers.keys()].some((key) => /^(icy-|ice-|x-audiocast-)/i.test(key));
  return { name, bitrate, live };
}

/** A file's name, for a link whose audio carries no title. */
function fileNameOf(address: string): string {
  try {
    const url = new URL(address);
    return decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "") || url.hostname;
  } catch {
    return address;
  }
}

function hostOf(address: string): string {
  try {
    return new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** mediaplex reads a file's length and tags from its first bytes (2 MB at most), within PROBE_TIMEOUT_MS. */
async function probeFile(body: Readable): Promise<FileProbe> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const { result, stream } = await Promise.race([
      probeStream(body),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("probe timed out")), PROBE_TIMEOUT_MS);
      })
    ]);
    stream.destroy();
    const meta = readMetadata(result);
    const durationSec = Number(result.duration) > 0 ? Math.round(Number(result.duration)) : null;
    return { durationSec, title: meta.title?.trim() || null, author: meta.author?.trim() || null };
  } catch {
    return { durationSec: null, title: null, author: null };
  } finally {
    if (timer) clearTimeout(timer);
    body.destroy();
  }
}

/** Read at most `max` bytes of a response as text. */
async function readText(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  void reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).subarray(0, max).toString("utf8");
}

function isPlaylistResponse(address: string, response: Response): boolean {
  return isPlaylistContentType(response.headers.get("content-type")) || webAudioLinkKind(address) === "playlist";
}

/** A playlist file's entries worth queueing: a playlist inside a playlist is not followed. */
function playlistEntries(text: string, base: string): PlaylistFileEntry[] {
  return parsePlaylistFile(text, base).filter((entry) => webAudioLinkKind(entry.url) !== "playlist");
}

/**
 * Direct audio links for the one play pipeline: a file (mp3, flac, wav, ogg,
 * opus, m4a, aac…), a radio stream, and M3U / PLS playlist files. Everything
 * goes through safeFetch (public addresses only) and services/httpAudioStream.ts,
 * the same reader as radio-browser stations and podcast episodes: a file waits
 * for FFmpeg and resumes where it broke off, a stream reconnects, drops what
 * a paused player cannot take and shows the song on air (ICY).
 *
 * A link is judged by what its server answers:
 *  - a playlist file (by type or extension) is expanded; a radio playlist (no
 *    lengths, the same station on one or more servers) is one live track that
 *    plays its first stream; HLS playlists are refused;
 *  - a stream (ICY headers) is one live track;
 *  - anything else with audio is a file, its length and tags read from its
 *    first bytes; without a length or a readable one it is a stream;
 *  - a web page or other content is refused (`refusalFor` says why).
 */
export class WebAudioExtractor extends BaseExtractor<WebAudioExtractorOptions> {
  public static identifier = WEB_AUDIO_EXTRACTOR_ID;

  private readonly refusals = new TtlCache<WebAudioRefusal>(REFUSAL_TTL_MS, 200);

  private get fetchImpl(): typeof fetch {
    return this.options.fetch ?? safeFetch;
  }

  public async validate(query: string, type?: SearchQueryType | null): Promise<boolean> {
    return typeof query === "string" && (type === (WEB_AUDIO_QUERY_TYPE as SearchQueryType) || webAudioLinkKind(query) !== null);
  }

  /** Why the last search for `url` found nothing to play, while it is fresh; null when it did not fail. */
  public refusalFor(url: string): WebAudioRefusal | null {
    return this.refusals.get(url.trim()) ?? null;
  }

  public async handle(query: string, context: ExtractorSearchContext): Promise<ExtractorInfo> {
    const address = query.trim();
    const found = await this.lookUp(address, context.requestedBy ?? undefined);
    if ("refusal" in found) {
      this.refusals.set(address, found.refusal);
      return this.createResponse();
    }
    this.refusals.delete(address);
    return found;
  }

  public async getRelatedTracks(): Promise<ExtractorInfo> {
    return this.createResponse();
  }

  public async stream(track: Track): Promise<ExtractorStreamable> {
    const raw = (track.raw ?? {}) as Partial<WebAudioRaw>;
    // A track brought back by a restart or a saved collection only has its link and length.
    const rebuilt = raw.live === undefined;
    const live = raw.live ?? !track.durationMS;
    const source = raw.streams?.[0] ?? (rebuilt && webAudioLinkKind(track.url) !== "file" ? () => this.streamAddressOf(track.url) : track.url);
    return openHttpAudioStream(source, {
      live,
      highWaterMark: live ? LIVE_BUFFER_BYTES : this.options.highWaterMark ?? DEFAULT_BUFFER_BYTES,
      label: track.title,
      ...(live ? { onTitle: (title: string) => setOnAir(track, title), maxBytesPerSecond: liveRateCap(raw.bitrate) } : {}),
      fetch: this.options.fetch
    }) as unknown as Readable;
  }

  private async lookUp(address: string, requestedBy: Track["requestedBy"] | undefined): Promise<ExtractorInfo | { refusal: WebAudioRefusal }> {
    let response: Response;
    try {
      response = await this.fetchImpl(address, { headers: { "User-Agent": HTTP_AUDIO_USER_AGENT, Accept: "*/*" }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    } catch (error) {
      console.warn(`[WebAudio] ${address}: ${(error as Error)?.message ?? error}`);
      return { refusal: "unreachable" };
    }
    const drop = (): void => void response.body?.cancel().catch(() => undefined);
    if (!response.ok || !response.body) {
      drop();
      return { refusal: "unreachable" };
    }
    if (isPlaylistResponse(address, response)) {
      const text = await readText(response, MAX_PLAYLIST_FILE_BYTES).catch(() => "");
      return this.playlistResponse(address, response.url || address, text, requestedBy);
    }
    if (audioContentProblem(response.headers.get("content-type"))) {
      drop();
      return { refusal: "notAudio" };
    }

    const stream = streamHeadersOf(response.headers);
    if (stream.live) {
      drop();
      const track = this.trackFor({ url: address, title: stream.name || fileNameOf(address), author: hostOf(address), durationSec: null }, { live: true, bitrate: stream.bitrate }, requestedBy);
      return this.createResponse(null, [track]);
    }
    const probe = await (this.options.probe ?? probeFile)(Readable.fromWeb(response.body as WebReadableStream));
    // No length anywhere and no size: audio that does not end (a stream server that sends no ICY headers).
    const live = !probe.durationSec && !Number(response.headers.get("content-length"));
    const track = this.trackFor(
      { url: address, title: probe.title || fileNameOf(address), author: probe.author || hostOf(address), durationSec: probe.durationSec },
      { live },
      requestedBy
    );
    return this.createResponse(null, [track]);
  }

  /** The address a link saved without its lookup streams from: the first entry of a playlist file, else the link. */
  private async streamAddressOf(address: string): Promise<string> {
    const response = await this.fetchImpl(address, { headers: { "User-Agent": HTTP_AUDIO_USER_AGENT }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    if (!isPlaylistResponse(address, response)) {
      void response.body?.cancel().catch(() => undefined);
      return address;
    }
    if (!response.ok) throw new Error(`the playlist answered HTTP ${response.status}`);
    const first = playlistEntries(await readText(response, MAX_PLAYLIST_FILE_BYTES), response.url || address)[0];
    if (!first) throw new Error("the playlist names no stream");
    return first.url;
  }

  /**
   * Whether a playlist file names a radio (the same station on one or more
   * servers) rather than a list of files: no entry has a length, and its
   * entries are no files by name, or its first entry streams (a station's
   * address often ends in .mp3 too).
   */
  private async isRadioPlaylist(entries: PlaylistFileEntry[]): Promise<boolean> {
    if (entries.some((e) => e.durationSec)) return false;
    if (!entries.some((e) => webAudioLinkKind(e.url) === "file")) return true;
    try {
      const response = await this.fetchImpl(entries[0].url, { headers: { "User-Agent": HTTP_AUDIO_USER_AGENT }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
      void response.body?.cancel().catch(() => undefined);
      return response.ok && (streamHeadersOf(response.headers).live || !Number(response.headers.get("content-length")));
    } catch {
      return false;
    }
  }

  private async playlistResponse(
    address: string,
    base: string,
    text: string,
    requestedBy: Track["requestedBy"] | undefined
  ): Promise<ExtractorInfo | { refusal: WebAudioRefusal }> {
    if (isHlsPlaylist(text)) return { refusal: "hls" };
    const entries = playlistEntries(text, base);
    if (!entries.length) return { refusal: "empty" };
    const name = nameOfPlaylistFile(address);

    if (await this.isRadioPlaylist(entries)) {
      const title = entries.find((e) => e.title)?.title || name;
      const track = this.trackFor({ url: address, title, author: hostOf(entries[0].url), durationSec: null }, { live: true, streams: entries.map((e) => e.url) }, requestedBy);
      return this.createResponse(null, [track]);
    }

    const tracks = entries
      .slice(0, WEB_PLAYLIST_LIMIT)
      .map((e) =>
        this.trackFor({ url: e.url, title: e.title || fileNameOf(e.url), author: hostOf(e.url), durationSec: e.durationSec }, { live: !e.durationSec && webAudioLinkKind(e.url) !== "file" }, requestedBy)
      );
    const playlist = new Playlist(this.context.player, {
      title: name,
      description: "",
      thumbnail: "",
      type: "playlist",
      source: "arbitrary",
      author: { name: hostOf(address), url: "" },
      tracks,
      id: address,
      url: address
    });
    for (const track of tracks) track.playlist = playlist;
    return this.createResponse(playlist, tracks);
  }

  private trackFor(
    entry: { url: string; title: string; author: string; durationSec: number | null },
    raw: WebAudioRaw,
    requestedBy: Track["requestedBy"] | undefined
  ): Track {
    const track = new Track(this.context.player, {
      title: truncate(entry.title, 200),
      description: "",
      author: entry.author,
      url: entry.url,
      thumbnail: "",
      // No length: shown as live (services/sourceQueries.ts isLiveTrack), no seek, no length limit.
      duration: entry.durationSec ? formatDuration(entry.durationSec * 1000) : "0:00",
      views: 0,
      requestedBy: requestedBy ?? undefined,
      source: "arbitrary",
      queryType: WEB_AUDIO_QUERY_TYPE as SearchQueryType,
      raw
    });
    track.extractor = this;
    return track;
  }
}
