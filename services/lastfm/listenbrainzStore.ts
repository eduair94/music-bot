import { LISTENBRAINZ_PROVIDER } from "./listenbrainz";
import { scrobbleAccounts } from "./accounts";

/** Linked ListenBrainz accounts: the user token, encrypted, linked with /lastfm listenbrainz link. */
export const listenbrainzAccounts = scrobbleAccounts(LISTENBRAINZ_PROVIDER);
