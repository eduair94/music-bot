import { Model, model, models, Schema } from "mongoose";
import { LINKED_ACCOUNTS_COLLECTION } from "../../shared/linkedAccounts";
import { decryptToken } from "../../shared/linkedAccountsServer";
import { LASTFM_PROVIDER, type LastfmAccountDoc } from "../../shared/lastfm";

/**
 * Linked Last.fm accounts, read and updated by the bot. They live in the
 * `linkedaccounts` collection beside the Spotify / YouTube connections
 * (provider "lastfm"); the dashboard writes them when someone links. Every
 * query here names the provider: the collection holds the other accounts too.
 */

const schema = new Schema<LastfmAccountDoc>(
  {
    userId: { type: String, required: true },
    provider: { type: String, required: true, default: LASTFM_PROVIDER },
    providerUserId: { type: String, required: true },
    displayName: { type: String, default: "" },
    accessToken: { type: String, required: true },
    scrobbling: { type: Boolean, default: true },
    brokenAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
// Same index as the other connections (one account per provider per user).
schema.index({ userId: 1, provider: 1 }, { unique: true });

const LastfmAccount: Model<LastfmAccountDoc> =
  (models.LastfmAccount as Model<LastfmAccountDoc>) || model<LastfmAccountDoc>("LastfmAccount", schema, LINKED_ACCOUNTS_COLLECTION);

const mine = (userId: string) => ({ userId, provider: LASTFM_PROVIDER });

export interface LastfmLink {
  /** Last.fm username. */
  name: string;
  scrobbling: boolean;
  /** Last.fm refused the session key: the user must link again. */
  broken: boolean;
}

export async function getLastfmLink(userId: string): Promise<LastfmLink | null> {
  const doc = await LastfmAccount.findOne(mine(userId), { providerUserId: 1, displayName: 1, scrobbling: 1, brokenAt: 1 }).lean().exec();
  if (!doc) return null;
  return { name: doc.displayName || doc.providerUserId, scrobbling: doc.scrobbling !== false, broken: Boolean(doc.brokenAt) };
}

/** Session keys of these users that can scrobble now (linked, scrobbling on, not broken). Unreadable keys are skipped. */
export async function scrobblingSessions(userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (userIds.length === 0) return out;
  const docs = await LastfmAccount.find(
    { userId: { $in: userIds }, provider: LASTFM_PROVIDER, scrobbling: { $ne: false }, brokenAt: null },
    { userId: 1, accessToken: 1 }
  )
    .lean()
    .exec();
  for (const doc of docs) {
    try {
      out.set(doc.userId, decryptToken(doc.accessToken));
    } catch {
      // Sealed with another LINKED_ACCOUNTS_KEY: it cannot be used until the user links again.
    }
  }
  return out;
}

/** Turn scrobbling on or off. False when the user has no Last.fm linked. */
export async function setScrobbling(userId: string, enabled: boolean): Promise<boolean> {
  const result = await LastfmAccount.updateOne(mine(userId), { $set: { scrobbling: enabled } }).exec();
  return result.matchedCount > 0;
}

/** Forget the link and its session key. False when there was none. */
export async function unlinkLastfm(userId: string): Promise<boolean> {
  const result = await LastfmAccount.deleteOne(mine(userId)).exec();
  return result.deletedCount > 0;
}

/**
 * Last.fm refused `sessionKey`. Marks the link broken only while that is
 * still the stored key (a retry can carry a key the user has replaced by
 * linking again since). True only the first time, so the user is told once.
 */
export async function markLastfmBroken(userId: string, sessionKey: string, now = new Date()): Promise<boolean> {
  const doc = await LastfmAccount.findOne({ ...mine(userId), brokenAt: null }, { accessToken: 1 }).lean().exec();
  if (!doc || !sameKey(doc.accessToken, sessionKey)) return false;
  const result = await LastfmAccount.updateOne(
    { ...mine(userId), brokenAt: null, accessToken: doc.accessToken },
    { $set: { brokenAt: now } }
  ).exec();
  return result.modifiedCount > 0;
}

function sameKey(sealed: string, sessionKey: string): boolean {
  try {
    return decryptToken(sealed) === sessionKey;
  } catch {
    return false;
  }
}
