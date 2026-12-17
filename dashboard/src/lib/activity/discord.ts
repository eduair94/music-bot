import "server-only";
import type { ActivityConfig } from "./config";
import type { ActivityUser } from "./tokens";

/**
 * The Discord calls behind the Activity's sign-in and its anti-spoofing:
 * the OAuth code from the Embedded App SDK's `authorize` is exchanged here
 * (the client secret never reaches the browser), and every join is checked
 * against the activity instance Discord reports (who is in it, which channel),
 * so nobody can join a room, or score in a server, they are not in.
 */

const API = "https://discord.com/api/v10";
const TIMEOUT_MS = 8000;

export class DiscordCallError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new DiscordCallError(`Discord ${path.split("?")[0]} answered ${res.status}`, res.status);
  return (await res.json()) as T;
}

/** OAuth code → access token (for the SDK's `authenticate`) and the user it belongs to. */
export async function exchangeCode(code: string, config: ActivityConfig): Promise<{ accessToken: string; user: ActivityUser }> {
  const token = await call<{ access_token: string }>("/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "authorization_code",
      code,
    }),
  });
  const me = await call<{ id: string; username: string; global_name?: string | null; avatar?: string | null }>("/users/@me", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  return {
    accessToken: token.access_token,
    user: { id: me.id, name: (me.global_name || me.username || "Player").slice(0, 64), avatar: me.avatar ?? null },
  };
}

export interface InstanceInfo {
  guildId: string | null;
  channelId: string;
  users: string[];
}

/** Who is in an activity instance and where it runs, or null when Discord knows no such instance. */
export async function lookupInstance(instanceId: string, config: ActivityConfig): Promise<InstanceInfo | null> {
  try {
    const instance = await call<{ location?: { channel_id?: string; guild_id?: string | null }; users?: string[] }>(
      `/applications/${config.clientId}/activity-instances/${encodeURIComponent(instanceId)}`,
      { headers: { Authorization: `Bot ${config.botToken}` } },
    );
    const channelId = instance.location?.channel_id;
    if (!channelId) return null;
    return { guildId: instance.location?.guild_id ?? null, channelId, users: Array.isArray(instance.users) ? instance.users : [] };
  } catch (error) {
    if (error instanceof DiscordCallError && error.status === 404) return null;
    throw error;
  }
}
