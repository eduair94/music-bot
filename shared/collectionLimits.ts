/**
 * How many saved playlists (collections) a member or a server keeps, shared
 * by the bot (services/collectionLimits.ts) and the dashboard
 * (dashboard/src/lib/collections.ts) so both refuse at the same number.
 * Pure: no imports.
 */

/**
 * Most tracks one collection keeps, Founder or not. The largest queue is
 * 1000 songs (shared/queueLimits.ts), so a bigger collection could never be
 * loaded in one go, and the cap keeps each document far below MongoDB's
 * 16 MB limit.
 */
export const MAX_COLLECTION_TRACKS = 1000;

/** Most collections one user (or server) can have without the Founder perk. */
export const MAX_COLLECTIONS_PER_USER = 50;

/**
 * Most collections when the member creating one has the Founder
 * `more_playlists` perk: ten times MAX_COLLECTIONS_PER_USER. Still a ceiling,
 * so copy says "up to 500", never "unlimited"; each one keeps up to
 * MAX_COLLECTION_TRACKS songs either way.
 */
export const FOUNDER_MAX_COLLECTIONS = 500;

/** The collection limit for a member with or without the `more_playlists` perk. */
export function collectionLimit(morePlaylists: boolean): number {
  return morePlaylists ? FOUNDER_MAX_COLLECTIONS : MAX_COLLECTIONS_PER_USER;
}
