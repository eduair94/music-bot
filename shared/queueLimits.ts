/**
 * How many songs a server's queue holds. Read by the bot (the play pipeline,
 * settings defaults, the one-time migration) and the dashboard (settings
 * schema and form), so both say the same numbers.
 */

/**
 * The queue limit of a server whose admins never chose one.
 *
 * Why 500 (2026-12-15): the busiest server filled the old 100 in one evening
 * (174 /play and 33 /radio in 4 h, many members adding) and two /play were
 * refused. A waiting song is a small discord-player Track object (a few KB),
 * so 500 per server is a few MB at most; a big YouTube or Spotify playlist
 * still loads in one go (both list up to the room left, songs stream when
 * their turn comes).
 */
export const DEFAULT_MAX_QUEUE_SIZE = 500;

/**
 * The default before 2026-12-16. Every server stored it; those that still
 * have it were moved to DEFAULT_MAX_QUEUE_SIZE once
 * (GuildSettingsService.migrateQueueLimit).
 */
export const OLD_DEFAULT_MAX_QUEUE_SIZE = 100;

/** The highest queue limit a server can set (/settings queue, the dashboard). */
export const MAX_QUEUE_SIZE_SETTING = 1000;

/** How far a Founder (the `bigger_queue` perk) can fill a queue. */
export const FOUNDER_MAX_QUEUE_SIZE = 1000;

/**
 * The limit for one member's adds. A Founder's songs can fill the queue to
 * FOUNDER_MAX_QUEUE_SIZE, except on a server whose admins set a limit below
 * the default: they chose a short queue, and that wins. Pure.
 */
export function queueCapFor(serverCap: number, biggerQueue: boolean): number {
  if (!biggerQueue || serverCap < DEFAULT_MAX_QUEUE_SIZE) return serverCap;
  return Math.max(serverCap, FOUNDER_MAX_QUEUE_SIZE);
}

/**
 * Most of one Founder's songs that wait ahead in the priority queue at once
 * (utils/queueOrder.ts): enough for a few requests and a playlist's opening,
 * few enough that one member's 1,000-song playlist can't hold everyone else
 * back for hours.
 */
export const PRIORITY_SONGS_WAITING = 10;
