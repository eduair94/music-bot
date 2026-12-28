import {
  BaseExtractor,
  type ExtractorInfo,
  type ExtractorSearchContext,
  type ExtractorStreamable,
  Playlist,
  type SearchQueryType,
  Track
} from "discord-player";
import type { Readable } from "stream";
import { formatDuration } from "../../utils/format";
import { openHttpAudioStream } from "../httpAudioStream";
import { isPodcastTrack, parsePodcastQuery, PODCAST_EXTRACTOR_ID, PODCAST_QUERY_TYPE, podcastQuery } from "../sourceQueries";
import { findEpisodeTitled } from "./episodeTitle";
import { findEpisode, followingEpisodes, type Episode } from "./feed";
import { podcastDirectory, type PodcastDirectory, type Show } from "./directory";

export interface PodcastExtractorOptions {
  /** Memory between the download and FFmpeg (as for songs: YTDLP_BUFFER_BYTES). */
  highWaterMark?: number;
  directory?: PodcastDirectory;
  /** For tests: what fetches the audio. */
  fetch?: typeof fetch;
}

const DEFAULT_BUFFER_BYTES = 8 * 1024 * 1024;

interface EpisodeRaw {
  showId: string;
  episodeKey: string;
  audioUrl?: string;
}

/**
 * Podcast episodes for the one play pipeline. A "podcast:" query (see
 * services/sourceQueries.ts) names a show (iTunes) and an episode of its RSS
 * feed, the latest by default, and optionally how many more to queue after
 * it (then the answer is a playlist, so the queue limit applies as to any
 * playlist). Episodes are ordinary tracks with a length: seek works.
 */
export class PodcastExtractor extends BaseExtractor<PodcastExtractorOptions> {
  public static identifier = PODCAST_EXTRACTOR_ID;

  private get directory(): PodcastDirectory {
    return this.options.directory ?? podcastDirectory;
  }

  public async validate(query: string, type?: SearchQueryType | null): Promise<boolean> {
    return typeof query === "string" && (type === (PODCAST_QUERY_TYPE as SearchQueryType) || isPodcastTrack({ url: query }));
  }

  public async handle(query: string, context: ExtractorSearchContext): Promise<ExtractorInfo> {
    const wanted = parsePodcastQuery(query);
    if (!wanted) return this.createResponse();
    const feed = await (wanted.named ? this.directory.episodesOfNamed(wanted.show, wanted.known) : this.directory.episodes(wanted.show));
    if (!feed?.episodes.length) return this.createResponse();
    // An episode another service named is that very one; words a member typed may be part of a title.
    const index = wanted.episode && wanted.episode === wanted.known ? findEpisodeTitled(feed.episodes, wanted.episode) : findEpisode(feed.episodes, wanted.episode);
    if (index < 0) return this.createResponse();

    const chosen = [feed.episodes[index], ...followingEpisodes(feed.episodes, index, wanted.more ?? 0)];
    const requestedBy = context.requestedBy ?? undefined;
    const tracks = chosen.map((episode) => this.trackFor(feed.show, episode, feed.image, requestedBy));
    if (tracks.length === 1) return this.createResponse(null, tracks);

    const playlist = new Playlist(this.context.player, {
      title: feed.show.title,
      description: "",
      thumbnail: feed.image || feed.show.artwork,
      type: "playlist",
      source: "arbitrary",
      author: { name: feed.show.author, url: "" },
      tracks,
      id: feed.show.id,
      url: ""
    });
    for (const track of tracks) track.playlist = playlist;
    return this.createResponse(playlist, tracks);
  }

  public async getRelatedTracks(): Promise<ExtractorInfo> {
    return this.createResponse();
  }

  public async stream(track: Track): Promise<ExtractorStreamable> {
    const raw = (track.raw ?? {}) as Partial<EpisodeRaw>;
    // A track brought back by a restart or a saved collection only has its query.
    const source =
      raw.audioUrl ??
      (async () => {
        const wanted = parsePodcastQuery(track.url);
        const feed = wanted ? await this.directory.episodes(wanted.show) : null;
        const episode = feed?.episodes.find((e) => e.key === wanted?.episode);
        if (!episode) throw new Error("the episode is no longer in the show's feed");
        return episode.audioUrl;
      });
    return openHttpAudioStream(source, {
      live: false,
      highWaterMark: this.options.highWaterMark ?? DEFAULT_BUFFER_BYTES,
      label: track.title,
      fetch: this.options.fetch
    }) as unknown as Readable;
  }

  private trackFor(show: Show, episode: Episode, showImage: string, requestedBy: Track["requestedBy"] | undefined): Track {
    const raw: EpisodeRaw = { showId: show.id, episodeKey: episode.key, audioUrl: episode.audioUrl };
    const track = new Track(this.context.player, {
      title: episode.title,
      description: show.title,
      author: show.title,
      url: podcastQuery({ show: show.id, episode: episode.key }),
      thumbnail: episode.image || showImage || show.artwork,
      // No length in the feed: the panel shows the time played (not "live"), seek is refused,
      // and a server with a song length limit refuses it (services/sourceQueries.ts fitsLengthLimit).
      duration: episode.durationMs ? formatDuration(episode.durationMs) : "0:00",
      views: 0,
      requestedBy: requestedBy ?? undefined,
      source: "arbitrary",
      queryType: PODCAST_QUERY_TYPE as SearchQueryType,
      raw
    });
    track.extractor = this;
    return track;
  }
}
