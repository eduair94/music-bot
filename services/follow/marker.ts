import { fleetKeys } from "../../shared/fleet";
import { getRedis, isRedisAvailable } from "../../shared/services/redis";

/**
 * Which instance plays along with whom in a server (Redis `follow:<guildId>`),
 * so the primary can route /follow stop and no two instances follow in one
 * server. Refreshed while the session lives; a crashed instance's marker is
 * gone within MARKER_TTL_S. Best effort: Redis down = no marker.
 */
export interface FollowMarker {
  instance: number;
  userId: string;
  voiceChannelId: string;
}

export const MARKER_TTL_S = 180;

export async function readFollowMarker(guildId: string): Promise<FollowMarker | null> {
  try {
    if (!(await isRedisAvailable())) return null;
    const raw = await getRedis().get(fleetKeys.follow(guildId));
    const parsed = raw ? (JSON.parse(raw) as Partial<FollowMarker>) : null;
    return parsed && typeof parsed.instance === "number" && typeof parsed.userId === "string" && typeof parsed.voiceChannelId === "string"
      ? (parsed as FollowMarker)
      : null;
  } catch {
    return null;
  }
}

export async function writeFollowMarker(guildId: string, marker: FollowMarker): Promise<void> {
  try {
    if (await isRedisAvailable()) await getRedis().set(fleetKeys.follow(guildId), JSON.stringify(marker), "EX", MARKER_TTL_S);
  } catch {
    // best effort
  }
}

/** Remove the marker if it is still this instance's. */
export async function clearFollowMarker(guildId: string, instance: number): Promise<void> {
  try {
    const marker = await readFollowMarker(guildId);
    if (marker?.instance === instance) await getRedis().del(fleetKeys.follow(guildId));
  } catch {
    // best effort
  }
}
