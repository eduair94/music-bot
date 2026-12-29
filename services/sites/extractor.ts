import { BaseExtractor, type ExtractorInfo, type ExtractorSearchContext, type ExtractorStreamable, Playlist, type SearchQueryType, Track } from "discord-player";
import type { spawn as nodeSpawn } from "child_process";
import type { Readable } from "stream";
import { formatDuration } from "../../utils/format";
import { TtlCache } from "../../utils/ttlCache";
import { openHttpAudioStream } from "../httpAudioStream";
import { ytdlpJson, type YtDlpJsonOptions } from "../ytdlpJson";
import { openYtDlpStream } from "../ytdlpStream";
import { bandcampAudio, describeBandcamp } from "./bandcamp";
import { parseSiteInfo, type SiteEntry, type SiteListing } from "./info";
import { classifySiteUrl, SITE_EXTRACTOR_ID, SITE_QUERY_TYPE, siteRefusalOf, type SiteId, type SiteLink, type SiteRefusal } from "./sites";

/** What describes a link: yt-dlp's JSON (services/ytdlpJson.ts), Bandcamp's page in the same form, or a stand-in in tests. */
export type DescribeFn = (url: string, options: Pick<YtDlpJsonOptions, "flat" | "limit">) => Promise<unknown>;

export interface SiteExtractorOptions {
  /** Memory between yt-dlp and FFmpeg for a recording (as for songs: YTDLP_BUFFER_BYTES). */
  highWaterMark?: number;
  describe?: DescribeFn;
  /** For tests: what starts yt-dlp for the audio. */
  spawn?: typeof nodeSpawn;
  /** For tests: what reads Bandcamp. */
  fetch?: typeof fetch;
}

/**
 * Audio first; a site with no audio-only format (Twitch clips) sends a small
 * video, whose sound is the same, rather than its largest.
 */
export const SITE_AUDIO_FORMAT = "bestaudio/best[height<=?480]/best";
/** Most entries one list link queues (play() then keeps what fits the queue). */
export const SITE_LIST_LIMIT = 200;

const DEFAULT_BUFFER_BYTES = 8 * 1024 * 1024;
/**
 * A live stream comes at the pace it is played; a big buffer would only
 * hold audio that is late by the time it is heard after a pause.
 */
const LIVE_BUFFER_BYTES = 1024 * 1024;
/** How long the reason a link gave nothing is kept for the reply that follows the search. */
const REFUSAL_TTL_MS = 5 * 60_000;

interface SiteRaw {
  site: SiteId;
  live: boolean;
  /** Listed without being opened: title, length and cover are filled in when it plays. */
  partial?: boolean;
}

/**
 * Bandcamp, Vimeo, Twitch, Mixcloud and Newgrounds links (services/sites/
 * sites.ts) for the one play pipeline. yt-dlp describes them (one run; a
 * list is read flat, so an album is one request) and streams them through
 * the same buffered pipe as YouTube songs (services/ytdlpStream.ts), with
 * the site's own audio format. A live Twitch channel is a live track: no
 * length, nothing to seek to (services/stations/liveReplay.ts). Bandcamp
 * alone is read and streamed from its own page (services/sites/bandcamp.ts).
 *
 * A list entry yt-dlp names without opening (a Bandcamp album's tracks have
 * no length in the flat listing, a Mixcloud list's mixes not even a title)
 * is queued with what is known and described in full when it plays. The
 * first one plays at once, so it is described before it is queued.
 */
export class SiteExtractor extends BaseExtractor<SiteExtractorOptions> {
  public static identifier = SITE_EXTRACTOR_ID;
  /** Ahead of the YouTube extractor, which takes any link of query type "auto". */
  public priority = 2;

  private readonly refusals = new TtlCache<SiteRefusal>(REFUSAL_TTL_MS, 200);
  private readonly filling = new WeakSet<Track>();

  private get describe(): DescribeFn {
    return this.options.describe ?? ((url, options) => (isBandcamp(url) ? describeBandcamp(url, this.options.fetch) : ytdlpJson(url, options)));
  }

  public async validate(query: string): Promise<boolean> {
    return typeof query === "string" && classifySiteUrl(query) !== null;
  }

  /** Why the last search for `url` found nothing to play, while it is fresh; null when it did not fail. */
  public refusalFor(url: string): SiteRefusal | null {
    const link = classifySiteUrl(url);
    return (link && this.refusals.get(link.url)) ?? null;
  }

  public async handle(query: string, context: ExtractorSearchContext): Promise<ExtractorInfo> {
    const link = classifySiteUrl(query);
    if (!link) return this.createResponse();
    const listing = await this.read(link);
    if (!listing) return this.createResponse();

    const requestedBy = context.requestedBy ?? undefined;
    const tracks = listing.entries.map((entry, i) => this.trackFor(link.site, entry, requestedBy, listing.kind === "list" && i > 0 && isPartial(entry)));
    if (listing.kind === "item") return this.createResponse(null, tracks);

    const playlist = new Playlist(this.context.player, {
      title: listing.title,
      description: "",
      thumbnail: listing.thumbnail ?? "",
      type: link.site === "bandcamp" ? "album" : "playlist",
      source: "arbitrary",
      author: { name: listing.author, url: "" },
      tracks,
      id: link.url,
      url: link.url
    });
    for (const track of tracks) track.playlist = playlist;
    return this.createResponse(playlist, tracks);
  }

  public async getRelatedTracks(): Promise<ExtractorInfo> {
    return this.createResponse();
  }

  public async stream(track: Track): Promise<ExtractorStreamable> {
    const raw = (track.raw ?? {}) as Partial<SiteRaw>;
    // A track brought back by a restart or a saved collection only has its link and length.
    const live = raw.live ?? classifySiteUrl(track.url)?.kind === "live";
    if (raw.partial) void this.fillIn(track);
    if (isBandcamp(track.url)) {
      return openHttpAudioStream(() => bandcampAudio(track.url, this.options.fetch), {
        live: false,
        highWaterMark: this.options.highWaterMark ?? DEFAULT_BUFFER_BYTES,
        label: track.title,
        fetch: this.options.fetch
      }) as unknown as Readable;
    }
    return openYtDlpStream(
      track.url,
      {
        cookies: false,
        format: SITE_AUDIO_FORMAT,
        highWaterMark: live ? LIVE_BUFFER_BYTES : this.options.highWaterMark ?? DEFAULT_BUFFER_BYTES,
        label: track.title
      },
      this.options.spawn
    ) as unknown as Readable;
  }

  /** The link's listing; null (and the reason kept for the reply) when yt-dlp gives nothing playable. */
  private async read(link: SiteLink): Promise<SiteListing | null> {
    try {
      const json = await this.describe(link.url, { flat: true, limit: SITE_LIST_LIMIT });
      const listing = parseSiteInfo(json, link.url, SITE_LIST_LIMIT, entryLink);
      if (!listing) {
        this.refusals.set(link.url, "unavailable");
        return null;
      }
      // The first entry starts now: describe it fully, so the panel shows its length and cover.
      if (listing.kind === "list" && isPartial(listing.entries[0])) {
        // Not described: it plays with what the listing knew (title, link), like the others.
        const first = listing.entries[0];
        listing.entries[0] = await this.describeEntry(first).catch((error) => {
          console.warn(`[Sites] Could not describe ${first.url}: ${(error as Error)?.message ?? error}`);
          return first;
        });
      }
      if (listing.kind === "item" && link.kind === "live" && !listing.entries[0].live) {
        // A channel link whose stream just ended is no recording to play.
        this.refusals.set(link.url, "offline");
        return null;
      }
      this.refusals.delete(link.url);
      return listing;
    } catch (error) {
      const message = (error as Error)?.message ?? String(error);
      console.warn(`[Sites] ${link.site} lookup failed for ${link.url}: ${message}`);
      this.refusals.set(link.url, siteRefusalOf(message, link.site));
      return null;
    }
  }

  /** One entry opened in full, keeping what the listing knew where yt-dlp now says less. */
  private async describeEntry(entry: SiteEntry): Promise<SiteEntry> {
    const full = parseSiteInfo(await this.describe(entry.url, {}), entry.url, 1)?.entries[0];
    if (!full) return entry;
    return {
      ...full,
      author: full.author || entry.author,
      thumbnail: full.thumbnail ?? entry.thumbnail
    };
  }

  /** Fill in a listed entry's title, artist, length and cover as it starts playing (once per track). */
  private async fillIn(track: Track): Promise<void> {
    if (this.filling.has(track)) return;
    this.filling.add(track);
    const raw = (track.raw ?? {}) as Partial<SiteRaw>;
    try {
      const full = await this.describeEntry({ url: track.url, title: track.title, author: track.author, durationSec: null, thumbnail: track.thumbnail || null, live: false });
      track.title = full.title;
      track.author = full.author || track.author;
      if (full.durationSec) track.duration = formatDuration(full.durationSec * 1000);
      if (full.thumbnail) track.thumbnail = full.thumbnail;
      track.raw = { ...raw, partial: false };
    } catch (error) {
      console.warn(`[Sites] Could not describe ${track.url}: ${(error as Error)?.message ?? error}`);
    }
  }

  private trackFor(site: SiteId, entry: SiteEntry, requestedBy: Track["requestedBy"] | undefined, partial: boolean): Track {
    const raw: SiteRaw = { site, live: entry.live, ...(partial ? { partial: true } : {}) };
    const track = new Track(this.context.player, {
      title: entry.title,
      description: "",
      author: entry.author,
      url: entry.url,
      thumbnail: entry.thumbnail ?? "",
      // Live: no length, so no seek and no song-length limit. An entry not opened yet:
      // no length either, but it is no live stream (services/sourceQueries.ts isLiveTrack).
      duration: entry.durationSec ? formatDuration(entry.durationSec * 1000) : "0:00",
      views: 0,
      requestedBy: requestedBy ?? undefined,
      // The site's name, for telemetry and the dashboard (discord-player only reads its own names).
      source: site as Track["source"],
      queryType: SITE_QUERY_TYPE as SearchQueryType,
      raw
    });
    track.extractor = this;
    return track;
  }
}

function isBandcamp(url: string): boolean {
  return classifySiteUrl(url)?.site === "bandcamp";
}

function isPartial(entry: SiteEntry | undefined): boolean {
  return Boolean(entry && !entry.live && entry.durationSec === null);
}

/** The link to keep for a list entry: one recording of these sites, else nothing (a Bandcamp page listing albums). */
function entryLink(url: string): string | null {
  const link = classifySiteUrl(url);
  return link?.kind === "item" ? link.url : null;
}
