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

/** How long after a bot check the next songs are still fetched ahead: longer than nearly every song, so a spell is followed to its end. */
export const SPELL_MS = 10 * 60_000;
/** How long the address of a song fetched ahead is good for, without asking again. */
const PREPARED_MS = 30 * 60_000;

/**
 * Songs fetched before their turn while YouTube refuses this server.
 *
 * A bot check comes in spells: on 2026-12-29 it refused every song from 00:37
 * to 02:34 UTC. Each one then waited for the service to download it: 14.8 s of
 * silence between songs (median of 53, 20 s at p90) against 1.9 s normally.
 * Asking for the next song while the current one plays takes that wait away.
 * The address is kept for the song's turn: the service usually answers for what
 * it fetched in under 0.5 s, but downloads it again when it could not write it down.
 * Outside a spell nothing is asked for: the local download is as fast.
 */
export class RemoteAhead {
  private refusedAt = Number.NEGATIVE_INFINITY;
  private readonly inFlight = new Map<string, Promise<string>>();
  private readonly prepared = new Map<string, { at: number; url?: string }>();

  constructor(private readonly ask: (source: string) => Promise<string> = remoteAudioUrl) {}

  /** YouTube just refused this server. */
  noteBotCheck(): void {
    this.refusedAt = Date.now();
  }

  get inSpell(): boolean {
    return Date.now() - this.refusedAt < SPELL_MS;
  }

  /** The address of the song's audio: fetched ahead, on its way already, or asked for now. */
  audioUrl(source: string): Promise<string> {
    const ready = this.prepared.get(source);
    if (ready?.url && Date.now() - ready.at < PREPARED_MS) {
      const { url } = ready;
      // Handed out once: a song that has to be fetched again may have had a bad file.
      ready.url = undefined;
      return Promise.resolve(url);
    }
    const running = this.inFlight.get(source);
    if (running) return running;
    const asked = this.ask(source).finally(() => this.inFlight.delete(source));
    this.inFlight.set(source, asked);
    return asked;
  }

  /** Have the service fetch a YouTube song that plays next. Only during a spell, once per song; never throws. */
  async prepare(source: string): Promise<void> {
    if (!/^https?:\/\/([\w-]+\.)?(youtube\.com|youtu\.be)\//i.test(source)) return;
    const now = Date.now();
    for (const [url, { at }] of this.prepared) if (now - at >= PREPARED_MS) this.prepared.delete(url);
    if (!this.inSpell || this.prepared.has(source)) return;
    const entry: { at: number; url?: string } = { at: now };
    this.prepared.set(source, entry);
    try {
      entry.url = await this.audioUrl(source);
    } catch (error) {
      // Its own turn asks again, and has other ways to play it.
      this.prepared.delete(source);
      console.warn(`[DiscordPlayer] Next song not fetched ahead: ${(error as Error)?.message ?? error}`);
    }
  }
}
