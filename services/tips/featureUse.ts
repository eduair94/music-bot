import type { TipFeature } from "../../shared/clips";
import { getRedis } from "../../shared/services/redis";
import type { BotEvent } from "../../shared/types";
import { withTimeout } from "../growth/logic";
import { TelemetryService } from "../telemetry";
import { guildEvent } from "../telemetry/events";
import { TIP_FEATURES, tipPendingKey } from "./logic";

/**
 * When each server last used the features tips teach (Redis hash
 * `features:<guildId>`, field = feature, value = ms; no TTL, one field per feature).
 * Commands and buttons both count. Using a feature a tip just pitched
 * (pending key, set when the tip posts) records `tip_followed`.
 */

const REDIS_TIMEOUT_MS = 2000;

/** The Redis calls this module makes, so tests can pass an in-memory stand-in. */
export interface FeatureRedis {
  hset(key: string, field: string, value: string | number): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
  getdel(key: string): Promise<string | null>;
}

export interface TipGuild {
  id: string;
  name: string;
  memberCount: number;
}

export const featuresKey = (guildId: string) => `features:${guildId}`;
const defaultRedis = () => getRedis() as unknown as FeatureRedis;
const defaultRecord = (event: BotEvent) => TelemetryService.getInstance().record(event);

const COMMAND_FEATURE: Record<string, TipFeature> = { lyrics: "lyrics", radio: "radio", guess: "guess", party: "party" };

/** The feature a slash command uses; `/guess stop|leaderboard` and `/ai playlist` use none, `/ai radio` is radio. */
export function featureForCommand(name: string, subcommand?: string | null): TipFeature | null {
  if (name === "ai") return subcommand === "radio" ? "radio" : null;
  if (name === "guess" && (subcommand === "stop" || subcommand === "leaderboard")) return null;
  return COMMAND_FEATURE[name] ?? null;
}

export function featureForComponent(customId: string): TipFeature | null {
  const [prefix, action] = customId.split(":");
  if (prefix === "lyrics" || (prefix === "player" && action === "lyrics")) return "lyrics";
  if (prefix === "player") return "panel";
  if (prefix === "guess" || prefix === "guessplay") return "guess";
  if (prefix === "party") return "party";
  return null;
}

/** Fire-and-forget: notes the use and closes a pending tip. Never throws, never waits more than 2 s. */
export async function noteFeatureUse(
  guild: TipGuild,
  feature: TipFeature,
  now = Date.now(),
  deps: { redis?: FeatureRedis; record?: (event: BotEvent) => void } = {}
): Promise<void> {
  const redis = deps.redis ?? defaultRedis();
  const record = deps.record ?? defaultRecord;
  const work = (async () => {
    await redis.hset(featuresKey(guild.id), feature, now);
    const pending = await redis.getdel(tipPendingKey(guild.id, feature));
    if (pending !== null) {
      const shownMs = Number(pending);
      const shownAt = Number.isFinite(shownMs) && shownMs > 0 ? new Date(shownMs) : undefined;
      record(guildEvent({ guildId: guild.id, event: "tip_followed", name: guild.name, memberCount: guild.memberCount, feature, shownAt }));
    }
  })();
  await withTimeout(work, REDIS_TIMEOUT_MS, undefined);
}

/** Last use per feature (ms); empty when Redis is down or slow. */
export async function readFeatureUse(
  guildId: string,
  deps: { redis?: Pick<FeatureRedis, "hgetall"> } = {}
): Promise<Partial<Record<TipFeature, number>>> {
  const redis = deps.redis ?? defaultRedis();
  const raw = await withTimeout(redis.hgetall(featuresKey(guildId)), REDIS_TIMEOUT_MS, {} as Record<string, string>);
  const out: Partial<Record<TipFeature, number>> = {};
  for (const feature of TIP_FEATURES) {
    const ms = Number(raw?.[feature]);
    if (raw?.[feature] && Number.isFinite(ms)) out[feature] = ms;
  }
  return out;
}
