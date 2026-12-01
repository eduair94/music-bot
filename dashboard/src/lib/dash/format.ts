import type { PlaybackState, Track } from "./types";

/** "4:18" / "1:02:09" → ms. Returns 0 for live streams or unknown values. */
export function parseDuration(text: string | undefined): number {
  if (!text) return 0;
  const parts = text.split(":").map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0) * 1000;
}

export function trackMs(track: Track | undefined): number {
  if (!track) return 0;
  return track.durationMs && track.durationMs > 0 ? track.durationMs : parseDuration(track.duration);
}

/** ms → "4:18" (or "1:02:09"). */
export function fmtMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Position right now, interpolated from the last measurement while playing. */
export function livePosition(state: PlaybackState | null | undefined, now = Date.now()): number {
  if (!state?.currentTrack) return 0;
  const dur = trackMs(state.currentTrack);
  const base = state.currentPosition ?? 0;
  if (!state.isPlaying || state.isPaused) return base;
  const at = state.positionAt || state.lastUpdated || now;
  const pos = base + Math.max(0, now - at);
  return dur > 0 ? Math.min(pos, dur) : pos;
}
