/**
 * Weekly schedules in UTC: the ISO week a moment falls in (for "once per
 * week" Redis locks) and the week's slot (a weekday and hour). Used by the
 * staff growth digest (services/growth/digest.ts) and the weekly Top 50
 * posts (services/weeklyCharts.ts).
 */

const DAY_MS = 86_400_000;

/** ISO 8601 week of `date` (UTC), e.g. "2026-W49"; weeks start on Monday, week 1 holds the year's first Thursday. */
export function isoWeekKey(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  // The Thursday of this week decides the ISO year.
  day.setUTCDate(day.getUTCDate() + 3 - ((day.getUTCDay() + 6) % 7));
  const year = day.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const firstThursday = jan4.getTime() + (3 - ((jan4.getUTCDay() + 6) % 7)) * DAY_MS;
  const week = 1 + Math.round((day.getTime() - firstThursday) / (7 * DAY_MS));
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/**
 * This week's slot: `weekdayUtc` (0 = Sunday, 1 = Monday) at `hourUtc`:00
 * UTC, in the week that started on the latest such weekday. Before the hour
 * on that weekday it is later today.
 */
export function weeklySlot(now: Date, weekdayUtc: number, hourUtc: number): Date {
  const daysSinceWeekday = (now.getUTCDay() - weekdayUtc + 7) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceWeekday, hourUtc));
}
