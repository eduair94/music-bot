import { BaseExtractor, type ExtractorInfo, type ExtractorSearchContext, type ExtractorStreamable, type SearchQueryType, Track } from "discord-player";
import type { Readable } from "stream";
import { i18n } from "../../utils/i18n";
import { openHttpAudioStream } from "../httpAudioStream";
import { isStationTrack, parseStationQuery, STATION_EXTRACTOR_ID, STATION_QUERY_TYPE, stationQuery } from "../sourceQueries";
import { setOnAir } from "./onAir";
import { radioBrowser, type RadioBrowser, type Station } from "./radioBrowser";

export interface StationExtractorOptions {
  /**
   * Live audio held for FFmpeg. What does not fit while the player is paused
   * is dropped (it would be stale), so this is about how late play resumes.
   */
  highWaterMark?: number;
  directory?: RadioBrowser;
  /** For tests: what fetches the audio. */
  fetch?: typeof fetch;
}

/** ~30 s of a 128 kbps station. */
const LIVE_BUFFER_BYTES = 512 * 1024;
/**
 * Least bitrate assumed for a station's rate cap. Listed bitrates are often 0
 * or lower than what is sent; this still lets lossless streams through.
 */
const MIN_ASSUMED_KBPS = 512;
/** A station may send this many times its bitrate (after its connect burst) before it is hung up. */
const RATE_HEADROOM = 4;

interface StationRaw {
  stationId: string;
  streamUrl?: string;
  homepage?: string;
  /** kbps as listed (0: unknown). */
  bitrate?: number;
}

/**
 * Internet radio stations from radio-browser.info as live tracks (no length,
 * nothing to seek to) for the one play pipeline. A station query (see
 * services/sourceQueries.ts) is sent here by the player service; the
 * track's stream is a live HTTP stream (services/httpAudioStream.ts).
 */
export class StationExtractor extends BaseExtractor<StationExtractorOptions> {
  public static identifier = STATION_EXTRACTOR_ID;

  /** Tracks whose play was already reported to the directory (a seek or an effect restarts the stream). */
  private readonly clicked = new WeakSet<Track>();

  private get directory(): RadioBrowser {
    return this.options.directory ?? radioBrowser;
  }

  public async validate(query: string, type?: SearchQueryType | null): Promise<boolean> {
    return typeof query === "string" && (type === (STATION_QUERY_TYPE as SearchQueryType) || isStationTrack({ url: query }));
  }

  public async handle(query: string, context: ExtractorSearchContext): Promise<ExtractorInfo> {
    const wanted = parseStationQuery(query);
    if (!wanted) return this.createResponse();
    const station = wanted.id ? await this.directory.byId(wanted.id) : (await this.directory.search(wanted, 1))[0] ?? null;
    if (!station) return this.createResponse();
    return this.createResponse(null, [this.trackFor(station, context.requestedBy ?? null)]);
  }

  public async getRelatedTracks(): Promise<ExtractorInfo> {
    return this.createResponse();
  }

  public async stream(track: Track): Promise<ExtractorStreamable> {
    const raw = (track.raw ?? {}) as Partial<StationRaw>;
    const id = raw.stationId ?? parseStationQuery(track.url)?.id ?? "";
    if (id && !this.clicked.has(track)) {
      this.clicked.add(track);
      void this.directory.click(id);
    }
    // A track brought back by a restart or a saved collection only has the station's id.
    const source =
      raw.streamUrl ??
      (async () => {
        const station = id ? await this.directory.byId(id) : null;
        if (!station) throw new Error("the station is no longer listed as working");
        return station.streamUrl;
      });
    return openHttpAudioStream(source, {
      live: true,
      highWaterMark: this.options.highWaterMark ?? LIVE_BUFFER_BYTES,
      label: track.title,
      onTitle: (title) => setOnAir(track, title),
      maxBytesPerSecond: (RATE_HEADROOM * Math.max(raw.bitrate ?? 0, MIN_ASSUMED_KBPS) * 1000) / 8,
      fetch: this.options.fetch
    }) as unknown as Readable;
  }

  private trackFor(station: Station, requestedBy: ExtractorSearchContext["requestedBy"]): Track {
    const author = [station.country, station.tags.slice(0, 2).join(", ")].filter(Boolean).join(" · ") || i18n.__("stations.author");
    const raw: StationRaw = { stationId: station.id, streamUrl: station.streamUrl, homepage: station.homepage, bitrate: station.bitrate };
    const track = new Track(this.context.player, {
      title: station.name,
      description: station.homepage,
      author,
      url: stationQuery({ id: station.id }),
      thumbnail: station.favicon,
      // Live: no length, so no seek and no song-length limit.
      duration: "0:00",
      views: 0,
      requestedBy: requestedBy ?? undefined,
      source: "arbitrary",
      queryType: STATION_QUERY_TYPE as SearchQueryType,
      raw
    });
    track.extractor = this;
    return track;
  }
}
