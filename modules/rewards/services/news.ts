import type { GuildQueue } from "discord-player";
import { DiscordPlayerService, hasSongOn } from "../../../services/discordPlayer";
import { PlayerPanelService } from "../../../services/playerPanel";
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

type News = Array<Pick<Earned, "userId" | "tasks" | "badges">>;
type Entry = { badge: BadgeId; task?: undefined } | { badge?: undefined; task: Task };
/** `people`: who earned it and when, for the last time. */
type Kept = Entry & { people: Map<string, number> };

const sessions = new Map<string, Map<string, Kept>>();

export function noteEarned(guildId: string, earned: News, now = Date.now()): void {
  for (const { userId, tasks, badges } of earned) {
    for (const badge of badges) keep(guildId, `badge:${badge}`, { badge }, userId, now);
    // A session can outlast the day, and the next day asks for other amounts of the same thing.
    for (const task of tasks) keep(guildId, `task:${task.period}:${task.id}:${task.target}`, { task }, userId, now);
  }
}

function keep(guildId: string, key: string, entry: Entry, userId: string, now: number): void {
  let session = sessions.get(guildId);
  if (!session) sessions.set(guildId, (session = new Map()));
  let kept = session.get(key);
  if (!kept) session.set(key, (kept = { ...entry, people: new Map() }));
  kept.people.set(userId, now);
}

/** Keeps what was just earned and shows it on the card of what plays there; it leaves the card when it is no longer new. */
export function showEarned(guildId: string, earned: News): GuildQueue | null {
  const queue = DiscordPlayerService.getInstance().getPlayer()?.nodes.get(guildId);
  // Between two sessions there is no card to show it on, and the next one did not earn it.
  if (!queue || !hasSongOn(queue) || !earned.some((e) => e.tasks.length || e.badges.length)) return queue ?? null;
  const panel = PlayerPanelService.getInstance();
  noteEarned(guildId, earned);
  panel.refresh(queue);
  setTimeout(() => !queue.deleted && panel.refresh(queue), LATEST_MS + 1000).unref();
  return queue;
}

const lastOf = ({ people }: Kept) => Math.max(...people.values());

/** Names and no sentence, so it reads the same for one person or ten, in any language. The last to earn it come first. */
function lineOf({ badge, task, people }: Kept): string {
  const ids = [...people].sort(([, a], [, b]) => b - a).map(([id]) => id);
  const who = ids.slice(0, MAX_NAMED).map((id) => `<@${id}>`).join(", ");
  const more = ids.length > MAX_NAMED ? ` +${ids.length - MAX_NAMED}` : "";
  return `${badge ? `🏅 **${badgeName(badge)}**` : `✅ ${taskText(task!)}`} · ${who}${more}`;
}

/** Badges before tasks, then the newest. */
const byWeight = (a: Kept, b: Kept) => Number(Boolean(b.badge)) - Number(Boolean(a.badge)) || lastOf(b) - lastOf(a);

export const sessionNews: ListenerNews = {
  latest(guildId) {
    const since = Date.now() - LATEST_MS;
    const [top] = [...(sessions.get(guildId)?.values() ?? [])]
      .map((kept) => ({ ...kept, people: new Map([...kept.people].filter(([, at]) => at > since)) }))
      .filter((kept) => kept.people.size)
      .sort(byWeight);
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
