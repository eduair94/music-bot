import { SITE_URL } from "./links";

/**
 * Short looping captures of the real bot, served by the site from
 * dashboard/public/media/clips/<id>.gif. Bump `version` when a file is
 * replaced: Discord caches media by URL, so the query string forces a refetch.
 */
export type ClipId = "first-song" | "panel" | "lyrics" | "guess" | "radio";

/** Features a "did you know" tip can teach; most are shown by a clip (CLIPS), party has none yet. */
export type TipFeature = "lyrics" | "radio" | "guess" | "panel" | "party";

export const CLIPS: Record<ClipId, { version: number; feature: TipFeature | null; captionKey: string }> = {
  "first-song": { version: 1, feature: null, captionKey: "featureClips.firstSong" },
  panel: { version: 1, feature: "panel", captionKey: "featureClips.panel" },
  lyrics: { version: 1, feature: "lyrics", captionKey: "featureClips.lyrics" },
  guess: { version: 1, feature: "guess", captionKey: "featureClips.guess" },
  radio: { version: 1, feature: "radio", captionKey: "featureClips.radio" }
};

export function clipUrl(id: ClipId): string {
  return `${SITE_URL}/media/clips/${id}.gif?v=${CLIPS[id].version}`;
}

/** The clip that shows `feature`, or null when it has none (its tip is text only). */
export function clipForFeature(feature: TipFeature): ClipId | null {
  return (Object.keys(CLIPS) as ClipId[]).find((c) => CLIPS[c].feature === feature) ?? null;
}
