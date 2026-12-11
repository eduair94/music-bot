import axios from "axios";
import { spotifyDataBase, spotifyDataHeaders } from "./spotifyData";

/**
 * YouTube audio through our data API (trustpilot repo, `/spotify-data/download_track`).
 *
 * That service downloads YouTube with everything we have: a pool of signed-in
 * accounts (rotated and quarantined on refusal), a PO token provider,
 * residential lanes and proxy fallback. It stores the audio on
 * youtube-db.checkleaked.com and answers with its address: ~0.5 s when the
 * song was fetched before, ~6 s when not (box83, 2026-12-11). The player
 * uses it when box83's own yt-dlp fails before any audio (a bot check on the
 * server's IP, a 403, a yt-dlp that went stale), not as the first try: the
 * local download is ~2 s and keeps the Opus original.
 *
 * It cannot help with age-restricted videos (it answers AGE_RESTRICTED); the
 * player finds another upload of the same song for those.
 */

/** How long to wait for the service to fetch a song (its own budget is ~70 s). */
export const REMOTE_TIMEOUT_MS = 30_000;

export function remoteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.YT_REMOTE_FALLBACK !== "0";
}

/** What to ask the service for: a video address as is, a "ytsearch1:" query as its words. */
export function remoteQuery(source: string): string {
  return source.replace(/^ytsearch\d*:/i, "").trim();
}

/** The audio file's address in a download_track answer, or null. */
export function downloadUrlOf(body: unknown): string | null {
  const download = (body as { youtube?: { download?: unknown } } | null)?.youtube?.download;
  const first = Array.isArray(download) ? download[0] : download;
  const url = (first as { url?: unknown } | undefined)?.url;
  return typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
}

/** Why the service did not give a file, in one line ("AGE_RESTRICTED: …"). */
export function remoteFailure(body: unknown, status?: number): string {
  const b = (body ?? {}) as { code?: unknown; message?: unknown; error?: unknown };
  const text = [b.code, b.message ?? b.error].filter((x) => typeof x === "string" && x).join(": ");
  return text || `download_track answered ${status ?? "without a file"}`;
}

/**
 * The address of the song's audio file, fetched by the data API. Throws with
 * the service's reason when it has none.
 */
export async function remoteAudioUrl(source: string, timeoutMs = REMOTE_TIMEOUT_MS): Promise<string> {
  const q = remoteQuery(source);
  const isLink = /^https?:\/\//i.test(q);
  const response = await axios.get(`${spotifyDataBase()}/download_track`, {
    params: isLink ? { q } : { q, bypassSpotify: 1 },
    headers: spotifyDataHeaders(),
    timeout: timeoutMs,
    validateStatus: () => true
  });
  const url = response.status === 200 ? downloadUrlOf(response.data) : null;
  if (!url) throw new Error(`remote download failed — ${remoteFailure(response.data, response.status)}`);
  return url;
}
