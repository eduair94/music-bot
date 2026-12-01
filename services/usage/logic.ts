import { daysEndingOn, type UsageRolling } from "../../shared/usage";

/** One UTC day rebuilt from `botevents`: who ran commands, who asked for songs, how many songs. */
export interface EventDay {
  date: string;
  guilds: string[];
  /** Raw Discord ids of command users. */
  commandUsers: string[];
  /** Raw Discord ids of song requesters. */
  requesters: string[];
  plays: number;
}

export interface EventUsageRow extends UsageRolling {
  date: string;
  activeGuilds: number;
  activeUsers: number;
  commandUsers: number;
  plays: number;
}

/**
 * Pure: daily and rolling actives from event days (commands + song requests,
 * no listeners). Rolling windows only see the days given, so the oldest days
 * of a 90-day log undercount their 30-day window; that is the honest best.
 */
export function usageFromEvents(days: EventDay[]): EventUsageRow[] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const usersOf = (d: EventDay) => new Set([...d.commandUsers, ...d.requesters]);
  const union = (dates: string[], pick: (d: EventDay) => Iterable<string>) => {
    const out = new Set<string>();
    for (const date of dates) {
      const d = byDate.get(date);
      if (d) for (const v of pick(d)) out.add(v);
    }
    return out.size;
  };
  return [...days]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const week = daysEndingOn(d.date, 7);
      const month = daysEndingOn(d.date, 30);
      return {
        date: d.date,
        activeGuilds: new Set(d.guilds).size,
        activeUsers: usersOf(d).size,
        commandUsers: new Set(d.commandUsers).size,
        plays: d.plays,
        wauGuilds: union(week, (x) => x.guilds),
        wauUsers: union(week, usersOf),
        mauGuilds: union(month, (x) => x.guilds),
        mauUsers: union(month, usersOf)
      };
    });
}

/** Days the rollup rewrites on each run: yesterday (to finish it) and today. */
export function rollupDays(nowMs: number): string[] {
  const today = new Date(nowMs).toISOString().slice(0, 10);
  return daysEndingOn(today, 2);
}
