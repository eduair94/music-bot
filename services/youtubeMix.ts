import type { PlaylistEntry } from "./discordPlayer";
import { toSeconds, withTimeout, youtubeClient } from "./youtubeSearch";

/**
 * YouTube Mixes (list ids starting with "RD"), listed through YouTube Music.
 *
 * A Mix is made for the listener, not a playlist page: yt-dlp answers "This
 * playlist type is unviewable" for the links YouTube's app shares ("Mix -
 * <artist>", `playlist?list=RDEM…`), and "Unable to recognize playlist" for
 * the Mix of some videos, which leaves autoplay with nothing to play next
 * (prod 12-22: 7 of ~710 lookups, one of them the end of a session).
 * YouTube Music's "up next" answers for all of them with about 50 songs.
 */

const MIX_TIMEOUT_MS = 8_000;

/** The Mix a YouTube link points at: its list id, and the video it starts from when it has one. */
export function mixOf(url: string): { listId: string; videoId: string | null } | null {
  let link: URL;
  try {
    link = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)youtube\.com$/i.test(link.hostname)) return null;
  const listId = link.searchParams.get("list");
  if (!listId?.startsWith("RD")) return null;
  // "RD" + the video, or "RDAMVM" + the video (YouTube Music), is that video's own mix.
  return { listId, videoId: link.searchParams.get("v") ?? /^RD(?:AMVM)?([\w-]{11})$/.exec(listId)?.[1] ?? null };
}

const textOf = (field: any): string => (field?.runs ?? []).map((run: any) => String(run?.text ?? "")).join("").trim();

/** The first value under `key` anywhere in `node`. */
function findKey(node: any, key: string): any {
  if (!node || typeof node !== "object") return null;
  if (node[key]) return node[key];
  for (const value of Object.values(node)) {
    const found = findKey(value, key);
    if (found) return found;
  }
  return null;
}

/** The songs of an "up next" answer, in order. A song with a video version is wrapped once more. */
export function parseMix(data: unknown): PlaylistEntry[] {
  const items: any[] = findKey(data, "playlistPanelRenderer")?.contents ?? [];
  return items
    .map((item) => item?.playlistPanelVideoRenderer ?? item?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer)
    .filter((song) => song?.videoId && textOf(song.title))
    .map((song) => ({
      id: String(song.videoId),
      title: textOf(song.title),
      duration: toSeconds(textOf(song.lengthText)),
      uploader: textOf(song.shortBylineText) || null
    }));
}

/** Up to `limit` songs of the Mix at `url`; empty when the link is no Mix or YouTube Music gives none. Never throws. */
export async function listMix(url: string, limit: number): Promise<PlaylistEntry[]> {
  const mix = mixOf(url);
  if (!mix) return [];
  try {
    const lookup = async () => {
      const yt = await youtubeClient();
      return yt.actions.execute("/next", {
        playlistId: mix.listId,
        ...(mix.videoId ? { videoId: mix.videoId } : {}),
        client: "YTMUSIC",
        isAudioOnly: true
      });
    };
    const answer: any = await withTimeout(lookup(), MIX_TIMEOUT_MS);
    return parseMix(answer?.data).slice(0, limit);
  } catch (error) {
    console.warn(`[YouTubeMix] Could not list ${mix.listId}:`, (error as Error)?.message ?? error);
    return [];
  }
}
