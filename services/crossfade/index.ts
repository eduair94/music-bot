import { type GuildQueue, onAfterCreateStream, StreamType, type Track } from "discord-player";
import { type Readable, Transform, type TransformCallback } from "node:stream";
import { isGuessGameQueue } from "../discordPlayer";
import { GuildSettingsService } from "../guildSettings";
import { withTimeout } from "../growth/logic";
import { applyGainRamp, crossfadeSeconds, fadeGain } from "./logic";

/**
 * Applies the server's crossfade (/settings crossfade) to the audio. Every
 * stream discord-player builds (each song, seek and effect change) leaves its
 * DSP chain as 16-bit PCM and passes through `onAfterCreateStream`; with a
 * fade set, a FadeTransform goes there and scales each chunk by
 * logic.fadeGain at the song's position. Off (the default), the stream is
 * handed back untouched.
 *
 * The position is the player's own (`queue.node.playbackTime`: the DSP
 * seeker's sample count, so seeks and effect changes keep it right), the
 * length `estimatedDuration` (speed effects included). Skips, seeks and stops
 * work as before: the transform only scales samples and passes on the end,
 * an error or a teardown of the stream it wraps.
 */

const SETTINGS_TIMEOUT_MS = 500;

export class FadeTransform extends Transform {
  private gain = -1;
  private odd: Buffer | null = null;

  /** `target`: the volume (0..1) the audio should be at now. */
  constructor(private readonly target: () => number) {
    super();
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    let data: Buffer = this.odd ? Buffer.concat([this.odd, chunk] as readonly Uint8Array[]) : chunk;
    // Keep a lone trailing byte for the next chunk: samples are 2 bytes.
    this.odd = data.length % 2 ? data.subarray(data.length - 1) : null;
    if (this.odd) data = data.subarray(0, data.length - 1);
    let next = 1;
    try {
      next = this.target();
    } catch {
      next = 1;
    }
    const from = this.gain < 0 ? next : this.gain;
    this.gain = next;
    applyGainRamp(data, from, next);
    callback(null, data);
  }

  override _flush(callback: TransformCallback): void {
    callback(null, this.odd ?? undefined);
  }
}

/**
 * `source` through a FadeTransform, behaving towards the player like
 * `source` itself: its end ends the fade, its error errors it, its teardown
 * tears it down (without an error, as before), and a teardown from the player
 * side (skip, stop) reaches `source` and the download behind it.
 */
export function withFade(source: Readable, target: () => number): FadeTransform {
  const fade = new FadeTransform(target);
  source.on("error", (error) => fade.destroy(error));
  source.on("close", () => {
    if (!source.readableEnded && !fade.destroyed) fade.destroy();
  });
  fade.on("close", () => {
    if (!source.destroyed) source.destroy();
  });
  source.pipe(fade);
  return fade;
}

/** The volume a song should be at now, by its position in `queue`. Full volume once another song is playing. */
export function gainNow(queue: GuildQueue, track: Track, fadeMs: number): number {
  if (queue.deleted || queue.currentTrack !== track) return 1;
  return fadeGain(queue.node.playbackTime, queue.node.estimatedDuration, fadeMs);
}

async function fadeMsFor(guildId: string): Promise<number> {
  const settings = await withTimeout(GuildSettingsService.getInstance().getSettings(guildId), SETTINGS_TIMEOUT_MS, null).catch(() => null);
  return crossfadeSeconds(settings?.crossfadeSeconds) * 1000;
}

let installed = false;

/** Register the stream hook for every queue created from now on. Call once, before the first song. */
export function installCrossfade(): void {
  if (installed) return;
  installed = true;
  onAfterCreateStream(async (stream, queue, track) => {
    // A guess-the-song preview is short and must start at once.
    if (!track || isGuessGameQueue(queue)) return { stream, type: StreamType.Raw };
    const fadeMs = await fadeMsFor(queue.guild.id);
    if (fadeMs <= 0) return { stream, type: StreamType.Raw };
    return { stream: withFade(stream, () => gainNow(queue, track, fadeMs)), type: StreamType.Raw };
  });
}
