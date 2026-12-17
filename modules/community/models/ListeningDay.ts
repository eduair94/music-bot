import { type Model, model, models, Schema } from "mongoose";

/** Days kept: the 30-day window the views read, plus two of slack for time zones and late reads. */
export const LISTENING_DAY_TTL_SECONDS = 32 * 24 * 60 * 60;

/**
 * One server's listening on one UTC day, fed by every listening minute the
 * levels tracker pays (structs/activityEvents.ts listenMinute). Only ever `$inc`ed, so
 * several bots writing at once never lose a minute. The maps are keyed by
 * Discord ids and artist keys (logic.artistKey: letters, digits and spaces,
 * never "." or "$"), and stay small: one day of one server.
 *
 * Read by the server stats view (/leaderboard server), /rank's lineup and
 * /match. Holds only this server's data, so a server view never shows what
 * someone listened to elsewhere.
 */
export interface IListeningDay {
  guildId: string;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  /** Start of that day; the TTL index drops the row LISTENING_DAY_TTL_SECONDS later. */
  date: Date;
  /** Listener-minutes (two people for a minute = 2). */
  minutes: number;
  /** Listener-minutes per UTC hour ("0".."23"). */
  hours: Record<string, number>;
  /** Listener-minutes per voice channel id. */
  channels: Record<string, number>;
  /** Minutes per member id. */
  users: Record<string, number>;
  /** Minutes per member id, then per artist key. */
  taste: Record<string, Record<string, number>>;
  /** Display name per artist key (the last spelling heard). */
  names: Record<string, string>;
}

const listeningDaySchema = new Schema<IListeningDay>(
  {
    guildId: { type: String, required: true },
    day: { type: String, required: true },
    date: { type: Date, required: true },
    minutes: { type: Number, default: 0 },
    hours: { type: Schema.Types.Mixed, default: {} },
    channels: { type: Schema.Types.Mixed, default: {} },
    users: { type: Schema.Types.Mixed, default: {} },
    taste: { type: Schema.Types.Mixed, default: {} },
    names: { type: Schema.Types.Mixed, default: {} }
  },
  { timestamps: false, collection: "communitylisteningdays", versionKey: false, minimize: false }
);

listeningDaySchema.index({ guildId: 1, day: 1 }, { unique: true });
listeningDaySchema.index({ date: 1 }, { expireAfterSeconds: LISTENING_DAY_TTL_SECONDS });

export const ListeningDay: Model<IListeningDay> =
  (models.CommunityListeningDay as Model<IListeningDay> | undefined) ??
  model<IListeningDay>("CommunityListeningDay", listeningDaySchema);
