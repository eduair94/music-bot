import { Model, model, models, Schema } from "mongoose";
import { LINKED_ACCOUNTS_COLLECTION } from "../../shared/linkedAccounts";
import { decryptToken, encryptToken } from "../../shared/linkedAccountsServer";
import type { LastfmAccountDoc } from "../../shared/lastfm";

/**
 * Scrobbling accounts (Last.fm, ListenBrainz), read and updated by the bot.
 * They live in the `linkedaccounts` collection beside the Spotify / YouTube
 * connections, one document per user and provider, with the secret that
 * lets Bypass scrobble (a Last.fm session key, a ListenBrainz user token)
 * encrypted like the other connections' tokens. Every query names the
 * provider: the collection holds the other accounts too. Secrets never leave
 * this module except decrypted for the scrobbler, and are never logged.
 */

export type ScrobbleProvider = "lastfm" | "listenbrainz";

type ScrobbleAccountDoc = Omit<LastfmAccountDoc, "provider"> & { provider: string };

const schema = new Schema<ScrobbleAccountDoc>(
  {
    userId: { type: String, required: true },
    provider: { type: String, required: true },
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

const ScrobbleAccount: Model<ScrobbleAccountDoc> =
  (models.LastfmAccount as Model<ScrobbleAccountDoc>) || model<ScrobbleAccountDoc>("LastfmAccount", schema, LINKED_ACCOUNTS_COLLECTION);

export interface ScrobbleLink {
  /** The account's user name on the service. */
  name: string;
  scrobbling: boolean;
  /** The service refused the stored secret: the user must link again. */
  broken: boolean;
}

export interface ScrobbleAccounts {
  getLink(userId: string): Promise<ScrobbleLink | null>;
  /** Secrets of these users that can scrobble now (linked, scrobbling on, not broken). Unreadable ones are skipped. */
  sessions(userIds: string[]): Promise<Map<string, string>>;
  /** Store (or replace) the user's account; scrobbling on, not broken. */
  link(userId: string, name: string, secret: string): Promise<void>;
  /** Turn scrobbling on or off. False when the user has nothing linked. */
  setScrobbling(userId: string, enabled: boolean): Promise<boolean>;
  /** Forget the link and its secret. False when there was none. */
  unlink(userId: string): Promise<boolean>;
  /**
   * The service refused `secret`. Marks the link broken only while that is
   * still the stored secret (a retry can carry one the user has replaced by
   * linking again since). True only the first time, so the user is told once.
   */
  markBroken(userId: string, secret: string, now?: Date): Promise<boolean>;
}

function sameSecret(sealed: string, secret: string): boolean {
  try {
    return decryptToken(sealed) === secret;
  } catch {
    return false;
  }
}

export function scrobbleAccounts(provider: ScrobbleProvider): ScrobbleAccounts {
  const mine = (userId: string) => ({ userId, provider });
  return {
    async getLink(userId) {
      const doc = await ScrobbleAccount.findOne(mine(userId), { providerUserId: 1, displayName: 1, scrobbling: 1, brokenAt: 1 }).lean().exec();
      if (!doc) return null;
      return { name: doc.displayName || doc.providerUserId, scrobbling: doc.scrobbling !== false, broken: Boolean(doc.brokenAt) };
    },

    async sessions(userIds) {
      const out = new Map<string, string>();
      if (userIds.length === 0) return out;
      const docs = await ScrobbleAccount.find(
        { userId: { $in: userIds }, provider, scrobbling: { $ne: false }, brokenAt: null },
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
    },

    async link(userId, name, secret) {
      await ScrobbleAccount.updateOne(
        mine(userId),
        { $set: { providerUserId: name, displayName: name, accessToken: encryptToken(secret), scrobbling: true, brokenAt: null } },
        { upsert: true }
      ).exec();
    },

    async setScrobbling(userId, enabled) {
      const result = await ScrobbleAccount.updateOne(mine(userId), { $set: { scrobbling: enabled } }).exec();
      return result.matchedCount > 0;
    },

    async unlink(userId) {
      const result = await ScrobbleAccount.deleteOne(mine(userId)).exec();
      return result.deletedCount > 0;
    },

    async markBroken(userId, secret, now = new Date()) {
      const doc = await ScrobbleAccount.findOne({ ...mine(userId), brokenAt: null }, { accessToken: 1 }).lean().exec();
      if (!doc || !sameSecret(doc.accessToken, secret)) return false;
      const result = await ScrobbleAccount.updateOne({ ...mine(userId), brokenAt: null, accessToken: doc.accessToken }, { $set: { brokenAt: now } }).exec();
      return result.modifiedCount > 0;
    }
  };
}
