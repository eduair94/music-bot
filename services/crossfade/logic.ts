/**
 * Smooth transitions: each song fades in over its first seconds and out over
 * its last ones, so one song melts into the next instead of cutting. Pure
 * math here; services/crossfade/index.ts applies it to the audio.
 *
 * discord-player plays one song at a time, so the songs never overlap: this
 * is a fade-out then a fade-in, which is what "crossfade" means in Green-bot
 * and Jockie Music too.
 */

/** The longest fade a server can pick (/settings crossfade). 0 = off. */
export const MAX_CROSSFADE_SECONDS = 12;

/**
 * A song that plays on past the length it announced (a stream whose real
 * length differs from its metadata) goes back to full volume this long after
 * its "end", so a wrong length can never leave the rest of a song silent.
 */
export const OVERRUN_GRACE_MS = 1_000;

/** Seconds from the setting, held to 0..MAX (anything unreadable = off). */
export function crossfadeSeconds(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0;
  return Math.min(MAX_CROSSFADE_SECONDS, Math.max(0, n));
}

/** Equal-power curve: 0 → 0, 1 → 1, the loudness feels even across the fade. */
const curve = (t: number) => Math.sin((Math.min(1, Math.max(0, t)) * Math.PI) / 2);

/**
 * Volume (0..1) at `positionMs` of a song `durationMs` long, with fades of
 * `fadeMs`. A song with no length (a live stream) only fades in. A short song
 * fades over at most a quarter of its length each way.
 */
export function fadeGain(positionMs: number, durationMs: number, fadeMs: number): number {
  if (!(fadeMs > 0)) return 1;
  const known = durationMs > 0;
  const fade = known ? Math.min(fadeMs, durationMs / 4) : fadeMs;
  if (!(fade > 0)) return 1;
  let gain = positionMs < fade ? curve(positionMs / fade) : 1;
  if (known) {
    const remaining = durationMs - positionMs;
    if (remaining < -OVERRUN_GRACE_MS) return 1;
    if (remaining < fade) gain = Math.min(gain, curve(remaining / fade));
  }
  return gain;
}

/**
 * Scale 16-bit little-endian PCM samples in place, sliding from `from` to
 * `to` across the buffer (no audible steps between two chunks). `buffer`
 * holds whole samples (an even number of bytes).
 */
export function applyGainRamp(buffer: Buffer, from: number, to: number): void {
  const samples = buffer.length >> 1;
  if (samples === 0 || (from === 1 && to === 1)) return;
  const step = (to - from) / samples;
  for (let i = 0; i < samples; i++) {
    const offset = i << 1;
    const value = Math.round(buffer.readInt16LE(offset) * (from + step * i));
    buffer.writeInt16LE(value > 32767 ? 32767 : value < -32768 ? -32768 : value, offset);
  }
}
