import { fleetKeys } from "../../shared/fleet";
import { getRedis, isRedisAvailable } from "../../shared/services/redis";

/**
 * Which instance plays along with whom in a server (Redis `follow:<guildId>`),
 * so the primary can route /follow stop and no two instances follow in one
 * server. Claimed atomically (SET NX) before the first song, refreshed and
 * released only by the session that holds it (compare-and-set on the whole
 * value, which names the session), so a late refresh can't bring back a
 * released marker. A crashed instance's marker is gone within MARKER_TTL_S.
 * Best effort: with Redis down every claim succeeds (one follow per instance).
 */
export interface FollowMarker {
  instance: number;
  userId: string;
  voiceChannelId: string;
  /** The listen-along session holding it (unique per process and start). */
  session: string;
}

export const MARKER_TTL_S = 180;

/** Extend or delete the key only while it still holds this exact value. */
const REFRESH = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('expire', KEYS[1], ARGV[2]) else return 0 end";
const RELEASE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

function parse(raw: string | null): FollowMarker | null {
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<FollowMarker>) : null;
    return parsed && typeof parsed.instance === "number" && typeof parsed.userId === "string" && typeof parsed.voiceChannelId === "string"
      ? ({ session: "", ...parsed } as FollowMarker)
      : null;
  } catch {
    return null;
  }
}

export async function readFollowMarker(guildId: string): Promise<FollowMarker | null> {
  try {
    if (!(await isRedisAvailable())) return null;
    return parse(await getRedis().get(fleetKeys.follow(guildId)));
  } catch {
    return null;
  }
}

/**
 * Take the server's marker for `marker.session`. False when another session
 * holds it, except one left by this instance before a restart (the caller
 * has no session there), which is replaced.
 */
export async function claimFollowMarker(guildId: string, marker: FollowMarker): Promise<boolean> {
  try {
    if (!(await isRedisAvailable())) return true;
    const redis = getRedis();
    const key = fleetKeys.follow(guildId);
    const value = JSON.stringify(marker);
    if (await redis.set(key, value, "EX", MARKER_TTL_S, "NX")) return true;
    const held = await redis.get(key);
    if (parse(held)?.instance !== marker.instance) return false;
    // Ours from before a restart: swap it only if nobody changed it meanwhile.
    return (await redis.eval(RELEASE, 1, key, held ?? "")) === 1 && Boolean(await redis.set(key, value, "EX", MARKER_TTL_S, "NX"));
  } catch {
    return true;
  }
}

export async function refreshFollowMarker(guildId: string, marker: FollowMarker): Promise<void> {
  try {
    if (await isRedisAvailable()) await getRedis().eval(REFRESH, 1, fleetKeys.follow(guildId), JSON.stringify(marker), MARKER_TTL_S);
  } catch {
    // best effort
  }
}

export async function releaseFollowMarker(guildId: string, marker: FollowMarker): Promise<void> {
  try {
    if (await isRedisAvailable()) await getRedis().eval(RELEASE, 1, fleetKeys.follow(guildId), JSON.stringify(marker));
  } catch {
    // best effort
  }
}
