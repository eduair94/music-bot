import "server-only";
import type Redis from "ioredis";
import type { Session } from "next-auth";
import { ClaudeCredits } from "../../../../shared/ai/claudeCredits";
import { configuredInstances } from "../../../../shared/fleet";
import {
  addTracks,
  createCollection,
  deleteCollection,
  getCollection,
  listCollections,
  removeTracks,
  renameCollection,
  type CollectionResult,
  type CollectionSummary,
} from "../collections";
import { fetchGuildRoles, fetchUserGuilds } from "../discord";
import { enhanceGuildsWithBotInfo } from "../discord-server";
import { aloneWithAnyInstance, GuildAccessError, readPlaybackSnapshot, resolveGuildAccess } from "../guild-access";
import { applySettingsPatch, savePermissionConfig, settingsDocument } from "../guild-settings";
import type { ICollection } from "../models/Collection";
import { SiteAssistantLog } from "../models/SiteAssistantLog";
import { connectToDatabase } from "../mongodb";
import { getPublicStats } from "../public-stats";
import { getRedis } from "../redis";
import { previewDashboardCommand, runDashboardCommand } from "../run-dashboard-command";
import { withTimeout } from "../with-timeout";
import type { ModelTurn, StreamModel } from "./agent";
import { readAssistantConfig, type AssistantConfig } from "./config";
import { confirmKey, memoryJtiStore, redisJtiStore, signConfirm, type JtiStore, type RedisLike } from "./confirm-token";
import { ConcurrencyGate, DailyBudget, memoryCounterStore, redisCounterStore, type CounterStore, type RedisCounterLike } from "./limits";
import { SYSTEM_PROMPT, type TurnContext } from "./prompt";
import { guildIdFromPath } from "./sitemap";
import type { TurnLog } from "./telemetry";
import { toolDefinitions } from "./tools/registry";
import type { ServerSummary, ToolDeps } from "./tools/types";
import { dashboardUsageStore, siteAssistantSpendToday } from "./usage-store";

/**
 * The site assistant's real dependencies: process singletons (config, credit
 * pool, limit stores, confirm key), the `ToolDeps` the tools act through
 * (the dashboard's own access checks, command bus and settings writes), the
 * model call and the turn log.
 */

export interface AssistantRuntime {
  /** `enabled` is also false when there is no auth secret: confirm tokens would be forgeable. */
  config: AssistantConfig;
  credits: ClaudeCredits;
  counters: CounterStore;
  jti: JtiStore;
  gate: ConcurrencyGate;
  budget: DailyBudget;
  key: Buffer;
  /** Keys the `userHash` in the turn logs. */
  secret: string;
}

/** A Redis that does not answer in this long counts as down for the call. */
const REDIS_TIMEOUT_MS = 1500;
/** The per-turn context must not hold up the answer: a slow Discord means "no current server". */
const CONTEXT_TIMEOUT_MS = 4000;
const MAX_NAME_CHARS = 100;
const MAX_PATH_CHARS = 200;

/** The dashboard's Redis, or null when none is configured (without asking `getRedis`, which logs on every call then). */
function redisClient(): Redis | null {
  if (!process.env.REDIS_URL && !process.env.REDIS_URI) return null;
  return getRedis();
}

/** Rejects (so the caller's in-memory fallback takes over) when Redis does not answer in time. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Redis timed out")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** `SET key value EX ttl NX` on ioredis, bounded in time. */
function jtiRedis(): RedisLike | null {
  const client = redisClient();
  if (!client) return null;
  const set = client.set.bind(client) as unknown as (key: string, value: string, ...args: (string | number)[]) => Promise<string | null>;
  return { set: (key, value, ...args) => within(set(key, value, ...args), REDIS_TIMEOUT_MS) };
}

/** `MULTI INCR / EXPIRE NX / EXEC` on ioredis (the counter store bounds the call itself). */
function counterRedis(): RedisCounterLike | null {
  const client = redisClient();
  if (!client) return null;
  return {
    multi() {
      const tx = client.multi();
      return {
        incr: (k) => tx.incr(k),
        expire: (k, s, mode) => tx.expire(k, s, mode),
        exec: () => tx.exec(),
      };
    },
  };
}

function authSecret(): string {
  // The secret Auth.js itself signs sessions with (lib/connections.ts reads it the same way).
  return (process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "").trim();
}

function createRuntime(): AssistantRuntime {
  const base = readAssistantConfig();
  const secret = authSecret();
  const config: AssistantConfig = { ...base, enabled: base.enabled && secret.length > 0 };
  return {
    config,
    credits: new ClaudeCredits({ store: dashboardUsageStore }),
    counters: redisCounterStore(counterRedis, memoryCounterStore()),
    jti: redisJtiStore(jtiRedis, memoryJtiStore()),
    gate: new ConcurrencyGate(config.maxConcurrent),
    budget: new DailyBudget(() => siteAssistantSpendToday(), () => config.dailyBudgetUsd),
    key: confirmKey(secret),
    secret,
  };
}

const globalForAssistant = globalThis as unknown as { siteAssistantRuntime?: AssistantRuntime };

/** Process singletons, kept on `globalThis` so dev hot reloads do not reset the limits. */
export function assistantRuntime(): AssistantRuntime {
  return (globalForAssistant.siteAssistantRuntime ??= createRuntime());
}

/** `text` cut to `max` characters without leaving half a surrogate pair. */
function cut(text: string, max: number): string {
  let out = text.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out;
}

const summaryOf = (c: ICollection): CollectionSummary => ({ id: String(c._id), name: c.name, trackCount: c.tracks.length });

function mapResult<T, U>(result: CollectionResult<T>, f: (value: T) => U): CollectionResult<U> {
  return result.ok ? { ok: true, value: f(result.value) } : result;
}

/** The visitor's servers, as the servers page sees them. Throws a `GuildAccessError` the tools map. */
async function listServersFor(session: Session | null): Promise<ServerSummary[]> {
  if (!session?.accessToken || !session.user?.discordId) throw new GuildAccessError(401, "Unauthorized");
  let guilds;
  try {
    guilds = await fetchUserGuilds(session.accessToken);
  } catch (error) {
    console.warn("[assistant] Could not list the user's servers:", error instanceof Error ? error.message : String(error));
    throw new GuildAccessError(503, "Could not reach Discord, try again in a moment");
  }
  const withBot = await enhanceGuildsWithBotInfo(guilds);
  return withBot.map((g) => ({ id: g.id, name: g.name, hasBypass: g.botInGuild, canManage: g.hasManagePermission }));
}

/** Everything a tool may touch, acting as the visitor of `session` (anonymous when null). */
export function toolDepsFor(session: Session | null): ToolDeps {
  const { key } = assistantRuntime();
  return {
    resolveAccess: (guildId) => resolveGuildAccess(session, guildId),
    listServers: () => listServersFor(session),
    readPlayback: (guildId, instance) => readPlaybackSnapshot(guildId, instance),
    aloneWithAnyInstance: (access) => aloneWithAnyInstance(access),
    runCommand: (access, command, params, instance) => runDashboardCommand(access, command, params, instance),
    previewCommand: (access, command, params, instance) => previewDashboardCommand(access, command, params, instance),
    settingsDocument: (access) => settingsDocument(access),
    applySettings: (access, changes) => applySettingsPatch(access, changes, { strict: true }),
    // The roles the dashboard's role picker offers: never @everyone (id = server id) or a role an app manages.
    guildRoles: async (guildId) =>
      (await fetchGuildRoles(guildId))
        .filter((role) => role.id !== guildId && !role.managed)
        .sort((a, b) => b.position - a.position)
        .map((role) => ({ id: role.id, name: role.name })),
    savePermissionConfig: (access, config) => savePermissionConfig(access, config),
    collections: {
      list: (userId) => listCollections(userId),
      get: async (userId, id) => {
        const doc = await getCollection(userId, id);
        if (!doc) return null;
        return { id: String(doc._id), name: doc.name, tracks: doc.tracks.map((t) => ({ title: t.title, author: t.author, url: t.url })) };
      },
      create: async (userId, name) => mapResult(await createCollection(userId, { name }), summaryOf),
      rename: async (userId, id, name) => mapResult(await renameCollection(userId, id, name), summaryOf),
      remove: (userId, id) => deleteCollection(userId, id),
      addTracks: (userId, id, tracks) => addTracks(userId, id, tracks),
      removeTracks: (userId, id, indexes) => removeTracks(userId, id, { indexes }),
    },
    publicStats: () => getPublicStats(),
    signConfirm: (input) => signConfirm(input, key),
  };
}

/** One streamed Messages call on the credit keys, with the frozen (cached) system prompt and tool list. */
export function streamModelFor(config: AssistantConfig, credits: ClaudeCredits): StreamModel {
  const system = [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }];
  const tools = toolDefinitions();
  return async ({ messages, toolChoice, signal, onText }): Promise<ModelTurn> => {
    // The SDK timeout bounds only time-to-headers; `signal` carries the client and the turn deadline.
    const result = await credits.streamMessage({
      feature: "site_assistant",
      body: {
        model: config.model,
        max_tokens: config.maxTokens,
        system,
        tools,
        tool_choice: { type: toolChoice },
        output_config: { effort: config.effort },
        messages,
      },
      signal,
      onText,
    });
    const message = result.message ?? {};
    return {
      content: Array.isArray(message.content) ? message.content : [],
      stopReason: typeof message.stop_reason === "string" ? message.stop_reason : null,
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cacheReadTokens: result.cacheReadTokens,
      costUsd: result.costUsd,
    };
  };
}

async function guildContext(guildId: string, deps: ToolDeps): Promise<NonNullable<TurnContext["guild"]>> {
  const access = await deps.resolveAccess(guildId);
  const instances = configuredInstances().map((m) => m.instance);
  const states = await Promise.all((instances.length > 0 ? instances : [1]).map((i) => deps.readPlayback(guildId, i).catch(() => null)));
  return { id: guildId, name: cut(access.guild.name, MAX_NAME_CHARS), botConnected: states.some((s) => Boolean(s?.isConnected)) };
}

/**
 * What the model is told about this turn. The current server comes from the
 * page path only, and only for a member who can open it; any failure (not a
 * member, Bypass not there, Discord slow) means "no current server".
 */
export async function turnContext(session: Session | null, path: string, deps: ToolDeps): Promise<TurnContext> {
  const signedIn = Boolean(session?.user?.discordId);
  const name = session?.user?.name?.trim();
  const guildId = guildIdFromPath(path);
  const guild = signedIn && guildId ? await withTimeout(guildContext(guildId, deps), CONTEXT_TIMEOUT_MS) : null;
  return {
    path: cut(path, MAX_PATH_CHARS),
    signedIn,
    displayName: signedIn && name ? cut(name, MAX_NAME_CHARS) : null,
    guild,
  };
}

/** Fire and forget: a turn never waits on, or fails because of, its log line. */
export function writeTurnLog(log: TurnLog): void {
  void (async () => {
    await connectToDatabase();
    await SiteAssistantLog.create(log);
  })().catch((error: unknown) => {
    console.warn("[assistant] turn log not saved:", error instanceof Error ? error.message : String(error));
  });
}
