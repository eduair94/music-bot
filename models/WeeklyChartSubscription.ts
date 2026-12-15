import { type Model, model, models, Schema } from "mongoose";

/**
 * A server's opt-in weekly Top 50 post (collection `weeklychartsubscriptions`,
 * one document per guild): which channel gets it and which country's chart.
 * Set with /settings weeklycharts; read by the primary's Monday sweep
 * (services/weeklyCharts.ts). Deleted when the server turns it off or resets its settings, when the channel
 * is deleted, or after WEEKLY_CHARTS_GIVE_UP_WEEKS weeks it could not post.
 */
export interface IWeeklyChartSubscription {
  guildId: string;
  channelId: string;
  /** Chart market code (services/charts.ts): ISO country, lowercase, or "global". */
  country: string;
  /** Who last set it up. */
  createdBy: string;
  updatedAt: Date;
  /** When the server subscribed: the first post is the first Monday slot after it. */
  since?: Date;
  /** Weeks in a row the post could not go out (no access); at WEEKLY_CHARTS_GIVE_UP_WEEKS the subscription goes. */
  failedWeeks?: number;
}

const schema = new Schema<IWeeklyChartSubscription>(
  {
    guildId: { type: String, required: true, unique: true },
    channelId: { type: String, required: true },
    country: { type: String, required: true },
    createdBy: { type: String, required: true },
    updatedAt: { type: Date, required: true, default: Date.now },
    since: Date,
    failedWeeks: Number
  },
  { collection: "weeklychartsubscriptions", versionKey: false }
);

export const WeeklyChartSubscription =
  (models.WeeklyChartSubscription as Model<IWeeklyChartSubscription> | undefined) ??
  model<IWeeklyChartSubscription>("WeeklyChartSubscription", schema);
export default WeeklyChartSubscription;
