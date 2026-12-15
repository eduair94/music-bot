import mongoose, { Model, Schema } from "mongoose";
import { LINKED_ACCOUNTS_COLLECTION } from "../../../../shared/linkedAccounts";
import { LASTFM_PROVIDER, type LastfmAccountDoc } from "../../../../shared/lastfm";

/**
 * A linked Last.fm account (shared/lastfm.ts): same `linkedaccounts`
 * collection as the Spotify / YouTube connections, provider "lastfm". The
 * dashboard writes it at the end of Last.fm web auth (/api/lastfm/callback);
 * the bot reads it to scrobble and marks it broken when Last.fm refuses the
 * session key. Every query must name the provider.
 */
export type ILastfmAccount = LastfmAccountDoc;

const lastfmAccountSchema = new Schema<ILastfmAccount>(
  {
    userId: { type: String, required: true },
    provider: { type: String, enum: [LASTFM_PROVIDER], required: true, default: LASTFM_PROVIDER },
    providerUserId: { type: String, required: true },
    displayName: { type: String, required: true },
    // The session key, encrypted, and left out of queries unless asked for ("+accessToken").
    accessToken: { type: String, required: true, select: false },
    scrobbling: { type: Boolean, default: true },
    brokenAt: { type: Date, default: null },
  },
  { timestamps: true, collection: LINKED_ACCOUNTS_COLLECTION },
);

// The same unique index as LinkedAccount: one account per provider per Discord user.
lastfmAccountSchema.index({ userId: 1, provider: 1 }, { unique: true });

export const LastfmAccount: Model<ILastfmAccount> =
  (mongoose.models.LastfmAccount as Model<ILastfmAccount>) || mongoose.model<ILastfmAccount>("LastfmAccount", lastfmAccountSchema);

export default LastfmAccount;
