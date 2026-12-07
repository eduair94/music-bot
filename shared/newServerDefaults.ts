/**
 * Settings a server gets when its settings document is first stored, where
 * they differ from what an older document without the key has always meant.
 * Both schemas (models/GuildSettings.ts and the dashboard's mirror) read it.
 */

/**
 * Autoplay starts on: when the queue runs out, related songs keep playing.
 *
 * Why (prod, 2026-12-07): of the 10 servers that played a song after joining
 * since 2026-11-29, none played on a second day; the only one with two days
 * of play had autoplay going. A document stored before this default has the
 * key set (GuildSettingsService.migrateMissingAutoplay wrote `false` where it
 * was missing), so only servers new from here on start with it.
 */
export const NEW_SERVER_AUTOPLAY = true;

/**
 * What a STORED settings document without the key means. The bot has always
 * read a missing `autoplay` as off, so code that fills a stored document's
 * missing keys must use these, not the schema defaults above.
 */
export const STORED_WITHOUT_KEY = { autoplay: false } as const;
