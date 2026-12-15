import type { TipFeature } from "../../shared/clips";

/**
 * "Did you know" tips: pure rules, no I/O. A tip is one short card with a
 * clip of a feature the server hasn't used lately, posted once per session
 * on the third song, at most every 3 days per server and twice per feature.
 */

/** The session's song that may carry a tip (the first two are left alone). */
export const TIP_SONG = 3;
/** One tip per server in this window (Redis NX, seconds). */
export const TIP_COOLDOWN_S = 3 * 86400;
/** The same feature is never pitched more than this many times to a server. */
export const TIP_MAX_PER_FEATURE = 2;
/** The tip deletes itself after this long. */
export const TIP_TTL_MS = 10 * 60 * 1000;
/** A feature used within this window is not worth a tip. */
export const FEATURE_FRESH_MS = 30 * 86_400_000;
/** How long a shown tip waits for its feature to be used (counts as followed). */
export const TIP_PENDING_S = 7 * 86400;

/** The order features are pitched in. */
export const TIP_ORDER: TipFeature[] = ["lyrics", "radio", "guess", "panel"];
/**
 * Pitched first, and only, when two or more members picked the session's
 * songs: /party lets them vote the next song instead of skipping each
 * other's (one 68-member server skipped 98 songs in under 10 s in a night).
 */
export const CROWD_TIPS: TipFeature[] = ["party"];
/** Every feature a tip can teach (the fields of `features:<guildId>`). */
export const TIP_FEATURES: TipFeature[] = [...CROWD_TIPS, ...TIP_ORDER];

export const tipCooldownKey = (guildId: string) => `tips:cooldown:${guildId}`;
export const tipCountKey = (guildId: string) => `tips:count:${guildId}`;
export const tipPendingKey = (guildId: string, feature: TipFeature) => `tips:pending:${guildId}:${feature}`;

export function tipEligible(p: {
  sessionTrack: number;
  guessGame: boolean;
  announceNowPlaying: boolean;
  tipsSetting: boolean | undefined;
  sessionPosted: boolean;
}): boolean {
  return p.sessionTrack === TIP_SONG && !p.guessGame && p.announceNowPlaying && p.tipsSetting !== false && !p.sessionPosted;
}

/** A song as far as who asked for it (discord-player's Track, or anything missing). */
type Requested = { requestedBy?: { id: string; bot?: boolean } | null } | null | undefined;

/** Two or more members (not bots) asked for the session's songs so far. */
export function sessionCrowd(tracks: Requested[]): boolean {
  const members = new Set<string>();
  for (const track of tracks) {
    const by = track?.requestedBy;
    if (by?.id && !by.bot) members.add(by.id);
  }
  return members.size >= 2;
}

export function pickTipFeature(p: {
  lastUsed: Partial<Record<TipFeature, number>>;
  shown: Partial<Record<TipFeature, number>>;
  now: number;
  /** See sessionCrowd: only then is a crowd tip (party) worth pitching. */
  crowd?: boolean;
}): TipFeature | null {
  const order = p.crowd ? TIP_FEATURES : TIP_ORDER;
  return (
    order.find((f) => {
      const used = p.lastUsed[f];
      const stale = used === undefined || p.now - used > FEATURE_FRESH_MS;
      return stale && (p.shown[f] ?? 0) < TIP_MAX_PER_FEATURE;
    }) ?? null
  );
}
