import type { BadgeId, Task } from "../../../shared/rewards";
import type { ListenerNews } from "../../../structs/listenerNews";
import { i18n } from "../../../utils/i18n";
import type { Earned } from "./progress";
import { badgeName, taskText } from "./views";

/**
 * The tasks and badges earned in each server's current session, for the
 * player card: the latest one while the music plays, all of them on its last
 * card. No post and no ping, so finished tasks can be said here. Kept in
 * memory: a restart only loses the lines, never what was earned.
 */

/** How long something earned stays on the playing card. */
export const LATEST_MS = 10 * 60_000;
const MAX_NAMED = 3;
const MAX_LINES = 5;

type Entry = { badge: BadgeId; task?: undefined } | { badge?: undefined; task: Task };
type Kept = Entry & { people: Set<string>; at: number };

const sessions = new Map<string, Map<string, Kept>>();

export function noteEarned(guildId: string, earned: Array<Pick<Earned, "userId" | "tasks" | "badges">>, now = Date.now()): void {
  for (const { userId, tasks, badges } of earned) {
    for (const badge of badges) keep(guildId, `badge:${badge}`, { badge }, userId, now);
    for (const task of tasks) keep(guildId, `task:${task.period}:${task.id}`, { task }, userId, now);
  }
}

function keep(guildId: string, key: string, entry: Entry, userId: string, now: number): void {
  let session = sessions.get(guildId);
  if (!session) sessions.set(guildId, (session = new Map()));
  let kept = session.get(key);
  if (!kept) session.set(key, (kept = { ...entry, people: new Set(), at: now }));
  kept.people.add(userId);
  kept.at = now;
}

/** Names first and no sentence, so it reads the same for one person or ten, in any language. */
function lineOf({ badge, task, people }: Kept): string {
  const ids = [...people];
  const who = ids.slice(0, MAX_NAMED).map((id) => `<@${id}>`).join(", ");
  const more = ids.length > MAX_NAMED ? ` +${ids.length - MAX_NAMED}` : "";
  return `${badge ? `🏅 **${badgeName(badge)}**` : `✅ ${taskText(task!)}`} · ${who}${more}`;
}

/** Badges before tasks, then the newest. */
const byWeight = (a: Kept, b: Kept) => Number(Boolean(b.badge)) - Number(Boolean(a.badge)) || b.at - a.at;

export const sessionNews: ListenerNews = {
  latest(guildId) {
    const since = Date.now() - LATEST_MS;
    const [top] = [...(sessions.get(guildId)?.values() ?? [])].filter((e) => e.at > since).sort(byWeight);
    return top ? lineOf(top) : null;
  },
  takeRecap(guildId) {
    const kept = [...(sessions.get(guildId)?.values() ?? [])].sort(byWeight);
    sessions.delete(guildId);
    if (!kept.length) return null;
    return () => {
      const lines = kept.slice(0, MAX_LINES).map(lineOf);
      if (kept.length > MAX_LINES) lines.push(`-# +${kept.length - MAX_LINES}`);
      return `**${i18n.__("rewards.news.session")}**\n${lines.join("\n")}`;
    };
  }
};
