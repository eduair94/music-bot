import type { ApplicationCommandOptionChoiceData, Guild, User } from "discord.js";

/**
 * /mod unban picks from the server's bans: Discord's user picker only lists
 * members, and a banned user is not one. The list is fetched once per server
 * and kept a short while, since autocomplete asks on every keystroke.
 */

const CACHE_MS = 30_000;
const MAX_BANS = 1000;
const cache = new Map<string, { at: number; users: { id: string; username: string; globalName: string | null }[] }>();

/** "<@123…>", "<@!123…>", a bare ID, or "name (123…)" → the user ID; null otherwise. */
export function parseUserReference(text: string): string | null {
  const match = /^(?:<@!?(\d{17,20})>|(\d{17,20})|.*\((\d{17,20})\))$/.exec(text.trim());
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

async function bannedUsers(guild: Guild) {
  const hit = cache.get(guild.id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.users;
  const bans = await guild.bans.fetch({ limit: MAX_BANS });
  const users = [...bans.values()].map((ban) => ({ id: ban.user.id, username: ban.user.username, globalName: ban.user.globalName }));
  cache.set(guild.id, { at: Date.now(), users });
  return users;
}

/** Up to 25 banned users whose name or ID contains `query`. Empty when the bot may not read bans. */
export async function banChoices(guild: Guild, query: string): Promise<ApplicationCommandOptionChoiceData<string>[]> {
  try {
    const needle = query.trim().toLowerCase();
    return (await bannedUsers(guild))
      .filter((u) => !needle || u.id.includes(needle) || u.username.toLowerCase().includes(needle) || u.globalName?.toLowerCase().includes(needle))
      .slice(0, 25)
      .map((u) => ({ name: `${u.globalName && u.globalName !== u.username ? `${u.globalName} · ` : ""}${u.username} (${u.id})`.slice(0, 100), value: u.id }));
  } catch {
    return [];
  }
}

/** The user an unban names: an ID or mention, else an exact username among the bans. */
export async function resolveBannedUser(guild: Guild, text: string): Promise<User | null> {
  let id = parseUserReference(text);
  if (!id) {
    const name = text.trim().toLowerCase();
    const found = (await bannedUsers(guild).catch(() => [])).find((u) => u.username.toLowerCase() === name || u.globalName?.toLowerCase() === name);
    id = found?.id ?? null;
  }
  if (!id) return null;
  return guild.client.users.fetch(id).catch(() => null);
}
