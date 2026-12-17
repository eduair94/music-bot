import type { ListeningMinute } from "../../../structs/activityEvents";
import { artistKey, type ArtistMinutes } from "../../../services/levels/logic";
import { lastUtcDays, utcDay } from "../../../shared/usage";
import type { IListeningDay } from "../models/ListeningDay";

/**
 * The pure side of the per-server listening days (models/ListeningDay.ts):
 * the update one listening minute makes, and what the views read back out of
 * a 30-day window. No Discord, no database.
 */

/** Days every community view looks back over, today included. */
export const WINDOW_DAYS = 30;

/** The UTC days of the window ending on `now`, oldest first. */
export function windowDays(now: number, days = WINDOW_DAYS): string[] {
  return lastUtcDays(days, now);
}

/** Discord snowflakes only: anything else must never become a field name. */
const SNOWFLAKE = /^\d{15,25}$/;

export interface DayUpdate {
  filter: { guildId: string; day: string };
  update: {
    $inc: Record<string, number>;
    $set?: Record<string, string>;
    $setOnInsert: { date: Date };
  };
}

/** The upsert one listening minute makes on its server's day row; null when there is nothing to store. */
export function minuteUpdate(minute: ListeningMinute): DayUpdate | null {
  const userIds = [...new Set(minute.userIds)].filter((id) => SNOWFLAKE.test(id));
  if (userIds.length === 0) return null;
  const day = utcDay(minute.at);
  const n = userIds.length;
  const inc: Record<string, number> = { minutes: n, [`hours.${new Date(minute.at).getUTCHours()}`]: n };
  if (minute.channelId && SNOWFLAKE.test(minute.channelId)) inc[`channels.${minute.channelId}`] = n;
  const key = minute.artist ? artistKey(minute.artist) : "";
  for (const id of userIds) {
    inc[`users.${id}`] = 1;
    if (key) inc[`taste.${id}.${key}`] = 1;
  }
  return {
    filter: { guildId: minute.guildId, day },
    update: {
      $inc: inc,
      ...(key && minute.artist ? { $set: { [`names.${key}`]: minute.artist } } : {}),
      $setOnInsert: { date: new Date(`${day}T00:00:00.000Z`) }
    }
  };
}

type DayRow = Partial<Pick<IListeningDay, "day" | "minutes" | "hours" | "channels" | "users" | "taste" | "names">>;

const entries = (map: Record<string, number> | undefined) => Object.entries(map ?? {}).filter(([, v]) => Number.isFinite(v) && v > 0);

export interface ServerListening {
  /** Listener-minutes in the window. */
  minutes: number;
  /** Different people who listened. */
  listeners: number;
  /** Days with any listening. */
  activeDays: number;
  /** Most minutes first. */
  topListeners: Array<{ userId: string; minutes: number }>;
  topChannels: Array<{ channelId: string; minutes: number }>;
  busiestDay: { day: string; minutes: number } | null;
  /** UTC hour 0-23 with the most listener-minutes across the window. */
  busiestHour: { hour: number; minutes: number } | null;
}

function ranked<K extends string>(totals: Map<string, number>, key: K, limit: number): Array<Record<K, string> & { minutes: number }> {
  return [...totals]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id, minutes]) => ({ [key]: id, minutes }) as Record<K, string> & { minutes: number });
}

/** Folds a window of day rows into what the server view shows. */
export function summarizeDays(days: readonly DayRow[], limit = 5): ServerListening {
  const users = new Map<string, number>();
  const channels = new Map<string, number>();
  const hours = new Map<number, number>();
  let minutes = 0;
  let activeDays = 0;
  let busiestDay: ServerListening["busiestDay"] = null;
  for (const row of days) {
    const dayMinutes = row.minutes ?? 0;
    if (dayMinutes <= 0) continue;
    minutes += dayMinutes;
    activeDays++;
    if (row.day && (!busiestDay || dayMinutes > busiestDay.minutes)) busiestDay = { day: row.day, minutes: dayMinutes };
    for (const [id, m] of entries(row.users)) users.set(id, (users.get(id) ?? 0) + m);
    for (const [id, m] of entries(row.channels)) channels.set(id, (channels.get(id) ?? 0) + m);
    for (const [hour, m] of entries(row.hours)) {
      const h = Number(hour);
      if (Number.isInteger(h) && h >= 0 && h < 24) hours.set(h, (hours.get(h) ?? 0) + m);
    }
  }
  let busiestHour: ServerListening["busiestHour"] = null;
  for (const [hour, m] of hours) if (!busiestHour || m > busiestHour.minutes) busiestHour = { hour, minutes: m };
  return {
    minutes,
    listeners: users.size,
    activeDays,
    topListeners: ranked(users, "userId", limit),
    topChannels: ranked(channels, "channelId", limit),
    busiestDay,
    busiestHour
  };
}

/** One member's artists in the window (minutes listened), most first. */
export function memberArtists(days: readonly DayRow[], userId: string): ArtistMinutes[] {
  const totals = new Map<string, number>();
  const names = new Map<string, string>();
  // Oldest first, so the newest spelling of a name wins.
  for (const row of [...days].sort((a, b) => (a.day ?? "").localeCompare(b.day ?? ""))) {
    for (const [key, m] of entries(row.taste?.[userId])) totals.set(key, (totals.get(key) ?? 0) + m);
    for (const [key, name] of Object.entries(row.names ?? {})) if (typeof name === "string" && name) names.set(key, name);
  }
  return [...totals]
    .map(([key, minutes]) => ({ key, name: names.get(key) ?? key, minutes }))
    .sort((a, b) => b.minutes - a.minutes || a.key.localeCompare(b.key));
}

/** Days in the window a member listened on. */
export function memberActiveDays(days: readonly DayRow[], userId: string): number {
  return days.filter((row) => (row.users?.[userId] ?? 0) > 0).length;
}
