import { LASTFM_PROVIDER } from "../../shared/lastfm";
import { scrobbleAccounts, type ScrobbleLink } from "./accounts";

/**
 * Linked Last.fm accounts (services/lastfm/accounts.ts holds the storage,
 * shared with ListenBrainz); the dashboard writes them when someone links.
 */
const lastfm = scrobbleAccounts(LASTFM_PROVIDER);

export type LastfmLink = ScrobbleLink;

export const getLastfmLink = lastfm.getLink;
/** Session keys of these users that can scrobble now (linked, scrobbling on, not broken). */
export const scrobblingSessions = lastfm.sessions;
export const setScrobbling = lastfm.setScrobbling;
export const unlinkLastfm = lastfm.unlink;
/** Last.fm refused `sessionKey` (error 9): see ScrobbleAccounts.markBroken. */
export const markLastfmBroken = lastfm.markBroken;
