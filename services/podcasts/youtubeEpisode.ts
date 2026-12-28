import { normalize } from "../songMatch";
import { isAnybodysTitle, sameEpisodeTitle } from "./episodeTitle";

/**
 * A podcast episode on YouTube, for when its show publishes no feed Apple's
 * directory knows (or the feed no longer holds it): many shows put every
 * episode on their channel under the same title. Pure: no network.
 */

/** An episode as the service it was shared from names it. */
export interface PodcastEpisode {
  title: string;
  show: string;
  durationSec: number | null;
}

/** A video a YouTube search listed. */
export interface EpisodeVideo {
  id: string;
  title: string;
  author: string | null;
  durationSec: number | null;
}

/** Someone else's upload counts only at the very same length. */
const EXACT_LENGTH_SEC = 5;
/** On the show's own channel the ads and the intro may differ. */
const CHANNEL_LENGTH_SEC = 120;

/** The words to search YouTube for. */
export function episodeSearchWords(episode: PodcastEpisode): string {
  return normalize(episode.title).includes(normalize(episode.show)) ? episode.title : `${episode.title} ${episode.show}`;
}

/**
 * The video that is `episode`, or null when none surely is: the same title
 * and the same length (looser on the show's own channel). A wrong hour-long
 * video is worse than none.
 */
export function pickEpisodeVideo<T extends EpisodeVideo>(episode: PodcastEpisode, videos: readonly T[]): T | null {
  const show = normalize(episode.show);
  if (!episode.durationSec) return null;
  const length = episode.durationSec;
  const anybodys = isAnybodysTitle(episode.title);
  // A re-upload may add the show's name to the title.
  const titles = [episode.title, `${episode.title} ${episode.show}`];
  const fits = videos.filter((video) => {
    if (!video.durationSec || !titles.some((title) => sameEpisodeTitle(video.title, title))) return false;
    const own = normalize(video.author ?? "") === show;
    // "Trailer" by someone else must also name the show.
    if (!own && anybodys && !normalize(video.title).includes(show)) return false;
    return Math.abs(video.durationSec - length) <= (own ? CHANNEL_LENGTH_SEC : EXACT_LENGTH_SEC);
  });
  return fits.sort((a, b) => Math.abs(a.durationSec! - length) - Math.abs(b.durationSec! - length))[0] ?? null;
}
