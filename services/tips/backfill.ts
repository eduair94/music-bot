import type { TipFeature } from "../../shared/clips";
import { BotEvent } from "../../models/BotEvent";
import { getRedis } from "../../shared/services/redis";
import { isPrimary } from "../../utils/instance";
import { DatabaseService } from "../database";
import { FEATURE_FRESH_MS } from "./logic";
import { featureForCommand, featuresKey } from "./featureUse";

/**
 * One-time seed of `features:<guild>` from the last 30 days of command
 * events, so a server that already used /lyrics before feature tracking
 * existed is not pitched lyrics. Runs once (Redis flag) on the primary bot.
 * Buttons were never logged, so only commands seed it.
 */

export const FEATURE_BACKFILL_KEY = "features:backfill:v1";
const FLAG_TTL_S = 180 * 86400;
/** Commands that can map to a feature (see featureForCommand). */
const BACKFILL_COMMANDS = ["lyrics", "radio", "guess", "ai"];

export interface CommandUseRow {
  guildId: string;
  command: string;
  subcommand?: string | null;
  ts: Date;
}

export interface BackfillRedis {
  hset(key: string, field: string, value: string | number): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
  set(key: string, value: string, ex: "EX", seconds: number, nx: "NX"): Promise<unknown>;
}

/** Latest use per server and feature, mapped the way live commands are. */
export function featureUseFromCommands(rows: CommandUseRow[]): Map<string, Partial<Record<TipFeature, number>>> {
  const out = new Map<string, Partial<Record<TipFeature, number>>>();
  for (const row of rows) {
    const feature = featureForCommand(row.command, row.subcommand);
    if (!feature) continue;
    const ms = row.ts.getTime();
    const uses = out.get(row.guildId) ?? {};
    if ((uses[feature] ?? 0) < ms) uses[feature] = ms;
    out.set(row.guildId, uses);
  }
  return out;
}

/** Successful, unrefused feature commands since `from`, latest per server/command/subcommand. */
async function loadCommandRows(from: Date): Promise<CommandUseRow[]> {
  const groups = await BotEvent.aggregate<{ _id: { g: string; c: string; s?: string }; ts: Date }>([
    {
      $match: {
        kind: "command",
        ok: true,
        refused: { $exists: false },
        // Commands outside a server are logged as "dm".
        guildId: { $exists: true, $ne: "dm" },
        command: { $in: BACKFILL_COMMANDS },
        ts: { $gte: from }
      }
    },
    { $group: { _id: { g: "$guildId", c: "$command", s: "$subcommand" }, ts: { $max: "$ts" } } }
  ])
    .option({ maxTimeMS: 20_000 })
    .exec();
  return groups.map((g) => ({ guildId: g._id.g, command: g._id.c, subcommand: g._id.s, ts: g.ts }));
}

/**
 * Seeds missing or older fields; never overwrites newer live data. Returns
 * the number of fields written (0 when it already ran).
 */
export async function backfillFeatureUse(
  deps: { redis?: BackfillRedis; loadRows?: (from: Date) => Promise<CommandUseRow[]>; now?: number } = {}
): Promise<number> {
  const redis = deps.redis ?? (getRedis() as unknown as BackfillRedis);
  const loadRows = deps.loadRows ?? loadCommandRows;
  const now = deps.now ?? Date.now();
  // Load before claiming, so a failed query leaves the flag unset and the next boot retries.
  const found = featureUseFromCommands(await loadRows(new Date(now - FEATURE_FRESH_MS)));
  const claimed = await redis.set(FEATURE_BACKFILL_KEY, String(now), "EX", FLAG_TTL_S, "NX");
  if (!claimed) return 0;

  let written = 0;
  for (const [guildId, uses] of found) {
    const current = await redis.hgetall(featuresKey(guildId));
    for (const [feature, ms] of Object.entries(uses)) {
      if (Number(current?.[feature] ?? 0) >= ms) continue;
      await redis.hset(featuresKey(guildId), feature, ms);
      written++;
    }
  }
  return written;
}

/** Primary bot, once Mongo is up; a skipped run retries on the next boot. Never throws. */
export async function startFeatureBackfill(): Promise<void> {
  if (!isPrimary || !DatabaseService.getInstance().isReady()) return;
  try {
    const written = await backfillFeatureUse();
    if (written) console.log(`[Tips] Feature use seeded from command history: ${written} entries`);
  } catch (error) {
    console.warn("[Tips] Feature use backfill failed:", (error as Error)?.message ?? error);
  }
}
