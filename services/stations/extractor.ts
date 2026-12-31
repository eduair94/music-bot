import { BaseExtractor, type ExtractorInfo, type ExtractorSearchContext, type ExtractorStreamable, type SearchQueryType, Track } from "discord-player";
import type { Readable } from "stream";
import { i18n } from "../../utils/i18n";
import { answersWithAudio, LIVE_BUFFER_BYTES, liveRateCap, openHttpAudioStream } from "../httpAudioStream";
import { isStationTrack, parseStationQuery, STATION_EXTRACTOR_ID, STATION_QUERY_TYPE, stationQuery, type StationQuery } from "../sourceQueries";
import { setOnAir } from "./onAir";
import { radioBrowser, type RadioBrowser, type Station } from "./radioBrowser";

/** Stations tried when the member named none, and how long each has to answer. */
const PICK_FROM = 3;
const PICK_WAIT_MS = 2500;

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
    const station = wanted.id ? await this.directory.byId(wanted.id) : wanted.name ? (await this.directory.search(wanted, 1))[0] : await this.pick(wanted);
    if (!station) return this.createResponse();
    return this.createResponse(null, [this.trackFor(station, context.requestedBy ?? null)]);
  }

  /**
   * A station for a member who named none (any, or one of a country or genre):
   * the first of a few that answers. Listed stations fail now and then, and
   * one picked for them must not be one of those. None answers: the first,
   * whose failure the player explains.
   */
  private async pick(wanted: StationQuery): Promise<Station | null> {
    const found = await this.directory.search(wanted, PICK_FROM);
    if (found.length < 2) return found[0] ?? null;
    const answers = found.map((station) => answersWithAudio(station.streamUrl, PICK_WAIT_MS, this.options.fetch));
    for (const [i, station] of found.entries()) if (await answers[i]) return station;
    return found[0];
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
      maxBytesPerSecond: liveRateCap(raw.bitrate),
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
