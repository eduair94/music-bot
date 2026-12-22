/**
 * Site assistant configuration, read from the environment.
 *
 * Pure on purpose (no `server-only`, no `@/` imports) so it can be unit-tested
 * and imported from any server module. Every value falls back to the project
 * default when the variable is missing, empty, non-numeric, negative or not
 * finite, so a typo in the deploy env can never switch a limit off by accident.
 */

export interface AgentLimits {
  maxRounds: number;
  maxToolCallsPerChat: number;
  maxCallsPerRound: number;
  deadlineMs: number;
}

export interface RateConfig {
  anonPer10Min: number;
  userPer10Min: number;
  userPerDay: number;
  globalPerHour: number;
}

export interface AssistantConfig {
  enabled: boolean;
  model: string;
  effort: "low" | "medium" | "high";
  maxTokens: number;
  limits: AgentLimits;
  rate: RateConfig;
  maxConcurrent: number;
  dailyBudgetUsd: number;
  logMessages: boolean;
}

type Env = Record<string, string | undefined>;

/** The newest Haiku (shared/ai/claudeModels.ts). */
const DEFAULT_MODEL = "haiku";
const EFFORTS = ["low", "medium", "high"] as const;

/** A plain non-negative decimal such as `5`, `0` or `1.5`; no sign, exponent, hex or whitespace. */
const PLAIN_NUMBER = /^\d+(?:\.\d+)?$/;

function num(raw: string | undefined, fallback: number): number {
  const text = raw?.trim();
  if (!text || !PLAIN_NUMBER.test(text)) return fallback;
  const n = Number(text);
  return Number.isFinite(n) ? n : fallback;
}

/** Counts and durations are whole numbers; a stray `2.5` rounds down. */
function int(raw: string | undefined, fallback: number): number {
  return Math.floor(num(raw, fallback));
}

export function readAssistantConfig(env: Env = process.env): AssistantConfig {
  const effort = EFFORTS.find((e) => e === env.ASSISTANT_EFFORT) ?? "low";
  return {
    enabled: env.ASSISTANT_ENABLED !== "false",
    model: env.ASSISTANT_MODEL?.trim() || DEFAULT_MODEL,
    effort,
    maxTokens: 2048,
    limits: {
      maxRounds: int(env.ASSISTANT_MAX_ROUNDS, 5),
      maxToolCallsPerChat: int(env.ASSISTANT_MAX_TOOL_CALLS, 8),
      maxCallsPerRound: int(env.ASSISTANT_MAX_CALLS_PER_ROUND, 4),
      deadlineMs: int(env.ASSISTANT_DEADLINE_MS, 45_000),
    },
    rate: {
      anonPer10Min: int(env.ASSISTANT_ANON_RATE, 10),
      userPer10Min: int(env.ASSISTANT_USER_RATE, 30),
      userPerDay: int(env.ASSISTANT_USER_DAILY, 150),
      globalPerHour: int(env.ASSISTANT_GLOBAL_HOURLY, 600),
    },
    maxConcurrent: int(env.ASSISTANT_MAX_CONCURRENT, 6),
    dailyBudgetUsd: num(env.ASSISTANT_DAILY_BUDGET_USD, 3),
    logMessages: env.ASSISTANT_LOG_MESSAGES === "true",
  };
}
