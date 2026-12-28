/**
 * Weekly schedules in UTC: the ISO week a moment falls in (for "once per
 * week" Redis locks) and the week's slot (a weekday and hour). Used by the
 * staff growth digest (services/growth/digest.ts) and the weekly Top 50
 * posts (services/weeklyCharts.ts).
 */

export { isoWeekKey } from "../shared/isoWeek";

/**
 * This week's slot: `weekdayUtc` (0 = Sunday, 1 = Monday) at `hourUtc`:00
 * UTC, in the week that started on the latest such weekday. Before the hour
 * on that weekday it is later today.
 */
export function weeklySlot(now: Date, weekdayUtc: number, hourUtc: number): Date {
  const daysSinceWeekday = (now.getUTCDay() - weekdayUtc + 7) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceWeekday, hourUtc));
}
