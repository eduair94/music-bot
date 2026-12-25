/**
 * Claude calls on the owner's plan credit keys.
 *
 * Each key in CLAUDE_CREDIT_KEYS belongs to a Claude Console organization
 * linked to a Claude plan, so its calls draw that plan's monthly included API
 * credits (they expire every billing cycle). Calls rotate across the keys and
 * skip any key that is out of credits, rejected, rate limited or over its
 * monthly cap. ANTHROPIC_API_KEY is used only when no credit key is configured.
 * When none can answer, the Claude subscription gateway is tried next. Its
 * tokens stay in the usage ledger with zero estimated cost and do not count
 * against the paid-credit monthly caps.
 *
 * When the subscription can't answer either, Gemini does (shared/ai/gemini.ts),
 * with its own cap and its usage under the key label "gemini". A request Claude
 * rejects as malformed, a refusal and an answer already under way never go to
 * Gemini. When it can't answer, the caller gets the error it always got.
 *
 * Env:
 *   CLAUDE_CREDIT_KEYS                 "label=sk-ant-...,label2=sk-ant-..." (or bare keys)
 *   CLAUDE_CREDIT_KEY_MONTHLY_CAP_USD  estimated spend per key per month before it is
 *                                      skipped (default 90; 0 = no cap). Keeps purchased
 *                                      credits on the same organization from being spent.
 *   CLAUDE_CREDIT_EXHAUSTED_RETRY_MIN  rest for a key that ran out (default 360)
 *   CLAUDE_CLI_API_KEY                 api-only key for https://claude-api.checkleaked.com,
 *                                      used after every eligible credit key
 *   GEMINI_FALLBACK_API_KEY            Gemini key, used after the subscription (unset = no
 *                                      Gemini). Not GEMINI_API_KEY: that one turns on /say
 *                                      (services/tts.ts).
 *   GEMINI_MONTHLY_CAP_USD             estimated Gemini spend per month (default 10; 0 = no cap)
 *
 * Ported from shop-search-engine/api/classes/ClaudeCredits.ts.
 *
 * Lives in shared/ so the bot and the dashboard use one pool. It has no
 * database import: each process passes its own UsageStore (the bot wraps this
 * class in services/ai/claudeCredits.ts with a Mongo-backed one).
 */
import Anthropic from "@anthropic-ai/sdk";
import { currentClaudeModel, testedClaudeModelBehind, withClaudeModel, type ClaudeModelsClient } from "./claudeModels";
import { GEMINI_PRICING, geminiClient } from "./gemini";

export interface CreditKey {
  label: string;
  apiKey: string;
}

export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ClaudeJsonRequest {
  /** Stored with the usage row ("ai_playlist"). */
  feature: string;
  /** `opus`, `sonnet` or `haiku` for the newest one of that tier, or a full id. */
  model: string;
  system: string;
  prompt: string;
  /** JSON Schema the answer must match (structured outputs). */
  schema: Record<string, unknown>;
  maxTokens: number;
  effort?: ClaudeEffort;
  timeoutMs?: number;
}

export interface ClaudeJsonResult<T> {
  data: T;
  model: string;
  key: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ClaudeStreamRequest {
  /** Stored with the usage row ("site_assistant"). */
  feature: string;
  /** Messages body; the SDK sets `stream`. `model` may be a tier, as in ClaudeJsonRequest. */
  body: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  onText?: (delta: string) => void;
}

export interface ClaudeStreamResult {
  /** BetaMessage: content, stop_reason, usage, model. */
  message: any;
  key: string;
  model: string;
  /** Input tokens billed, cache reads and writes included. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
}

/** Why a call returned nothing, for logs and the user-facing message. */
export type ClaudeFailure = "unconfigured" | "unavailable" | "refused" | "truncated" | "invalid" | "error" | "aborted";

export class ClaudeCallError extends Error {
  constructor(public readonly reason: ClaudeFailure, message?: string) {
    super(message ?? reason);
    this.name = "ClaudeCallError";
  }
}

/** Models that take `fallbacks: "default"` (a refusal is retried server-side on another model). */
const SERVER_FALLBACK_MODELS = new Set([
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5-6",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-6",
  "claude-sonnet-5-5"
]);

/** A model released after this code was tested is treated like the tested one of its tier. */
const knownModel = (model: string): string => {
  const id = currentClaudeModel(model);
  return testedClaudeModelBehind(id) ?? id;
};

/** USD per token. Unknown models are priced as Opus so the cap errs high. */
const PRICING: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1 / 1e6, output: 0.5 / 1e6 },
  "claude-sonnet-5-6": { input: 2 / 1e6, output: 10 / 1e6 },
  "claude-sonnet-5-5": { input: 2 / 1e6, output: 10 / 1e6 },
  "claude-sonnet-5": { input: 2 / 1e6, output: 10 / 1e6 },
  "claude-opus-5-6": { input: 4 / 1e6, output: 20 / 1e6 },
  "claude-opus-5-5": { input: 4 / 1e6, output: 20 / 1e6 },
  "claude-opus-5": { input: 5 / 1e6, output: 25 / 1e6 },
  "claude-opus-4-8": { input: 5 / 1e6, output: 25 / 1e6 },
  ...GEMINI_PRICING
};
const DEFAULT_PRICING = { input: 5 / 1e6, output: 25 / 1e6 };

export function estimateClaudeCost(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICING[knownModel(model)] || DEFAULT_PRICING;
  return inputTokens * p.input + outputTokens * p.output;
}

/** Pure: parse CLAUDE_CREDIT_KEYS. Labels default to k1, k2, … in order. */
export function parseCreditKeys(raw: string | undefined): CreditKey[] {
  const seen = new Set<string>();
  const keys: CreditKey[] = [];
  for (const item of String(raw || "").split(/[\s,;]+/)) {
    if (!item) continue;
    const eq = item.indexOf("=");
    const label = eq > 0 ? item.slice(0, eq).trim() : "";
    const apiKey = (eq > 0 ? item.slice(eq + 1) : item).trim();
    if (!apiKey || seen.has(apiKey)) continue;
    seen.add(apiKey);
    keys.push({ label: label || `k${keys.length + 1}`, apiKey });
  }
  return keys;
}

export type ClaudeErrorKind = "credits" | "auth" | "rate" | "transient" | "fatal";

/**
 * Pure: what an API error says about the KEY. Only `credits`, `auth` and
 * `rate` are specific to one organization, so only those move on to the next
 * key; the same bad request or an API-wide outage would fail on every key.
 */
export function classifyClaudeError(err: any): ClaudeErrorKind {
  const status: number | undefined = typeof err?.status === "number" ? err.status : undefined;
  const msg = String(err?.message || err || "");
  if (
    status === 402 ||
    /credit balance is too low/i.test(msg) ||
    /reached your specified API usage limits/i.test(msg) ||
    err?.type === "billing_error"
  ) {
    return "credits";
  }
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate";
  if (status === undefined || status === 408 || status === 409 || status >= 500) return "transient";
  return "fatal";
}

/** Pure: when a Console spend limit lifts ("You will regain access on 2026-12-01 at 00:00 UTC"). */
export function regainAccessAt(err: any): number | undefined {
  const m = /regain access on (\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2}) UTC/i.exec(String(err?.message || err || ""));
  if (!m) return undefined;
  const t = Date.parse(`${m[1]}T${m[2]}:00Z`);
  return Number.isFinite(t) ? t : undefined;
}

function retryAfterMs(err: any): number | undefined {
  const h = err?.headers;
  const raw = typeof h?.get === "function" ? h.get("retry-after") : h?.["retry-after"];
  const secs = parseFloat(String(raw ?? ""));
  return Number.isFinite(secs) && secs > 0 ? secs * 1000 : undefined;
}

/**
 * Pure: the Messages request body. Thinking is left at the model's default
 * (the current Opus and Sonnet can't turn it off; effort is the lever).
 */
export function buildClaudeParams(req: ClaudeJsonRequest): Record<string, unknown> {
  return {
    model: req.model,
    max_tokens: req.maxTokens,
    system: req.system,
    messages: [{ role: "user", content: req.prompt }],
    output_config: {
      ...(req.effort ? { effort: req.effort } : {}),
      format: { type: "json_schema", schema: req.schema }
    },
    ...(SERVER_FALLBACK_MODELS.has(knownModel(req.model)) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {})
  };
}

/**
 * Tokens billed for the call, cache reads/writes counted as input. When a
 * server-side fallback finished the answer the declined attempt was billed
 * too, so every sampled iteration is added up.
 */
export function sumUsage(u: any): { inputTokens: number; outputTokens: number } {
  const one = (x: any) => ({
    inputTokens: (x?.input_tokens || 0) + (x?.cache_read_input_tokens || 0) + (x?.cache_creation_input_tokens || 0),
    outputTokens: x?.output_tokens || 0
  });
  const iterations = (Array.isArray(u?.iterations) ? u.iterations : []).filter(
    (it: any) => it?.type === "message" || it?.type === "fallback_message"
  );
  if (!iterations.some((it: any) => it.type === "fallback_message")) return one(u);
  return iterations.reduce(
    (sum: { inputTokens: number; outputTokens: number }, it: any) => {
      const v = one(it);
      return { inputTokens: sum.inputTokens + v.inputTokens, outputTokens: sum.outputTokens + v.outputTokens };
    },
    { inputTokens: 0, outputTokens: 0 }
  );
}

type CreditClient = Pick<Anthropic, "beta"> & ClaudeModelsClient;

interface KeyState {
  key: CreditKey;
  client: CreditClient | null;
  restUntil: number;
  restReason: string;
}

export interface UsageStore {
  spendByKey(month: string): Promise<Record<string, number>>;
  record(row: { month: string; key: string; feature: string; model: string; inputTokens: number; outputTokens: number; costUsd: number }): Promise<void>;
}

export interface ClaudeCreditsOptions {
  keys?: CreditKey[];
  /** Key of the Claude subscription gateway; "" for none. */
  subscriptionApiKey?: string;
  monthlyCapUsd?: number;
  exhaustedRetryMs?: number;
  store: UsageStore;
  makeClient?: (apiKey: string, baseURL?: string) => CreditClient;
  /** Key of the Gemini fallback; "" for none. */
  geminiApiKey?: string;
  geminiMonthlyCapUsd?: number;
  now?: () => number;
}

/** The key label of Gemini's usage rows. */
const GEMINI_LABEL = "gemini";

const newKeyState = (label: string, apiKey: string): KeyState => ({ key: { label, apiKey }, client: null, restUntil: 0, restReason: "" });

function envNumber(name: string, fallback: number): number {
  const n = parseFloat(process.env[name] || "");
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function defaultKeys(): CreditKey[] {
  const pool = parseCreditKeys(process.env.CLAUDE_CREDIT_KEYS);
  if (pool.length) return pool;
  return process.env.ANTHROPIC_API_KEY ? [{ label: "env", apiKey: process.env.ANTHROPIC_API_KEY }] : [];
}

export class ClaudeCredits {
  private readonly states: KeyState[];
  private readonly subscription: KeyState | null;
  private readonly gemini: KeyState | null;
  private readonly monthlyCapUsd: number;
  private readonly geminiMonthlyCapUsd: number;
  private readonly exhaustedRetryMs: number;
  private readonly store: UsageStore;
  private readonly makeClient: (apiKey: string, baseURL?: string) => CreditClient;
  private readonly now: () => number;
  private cursor = 0;
  private spendMonth = "";
  private spend: Record<string, number> = {};
  private spendExpiry = 0;
  private spendFailUntil = 0;

  constructor(opts: ClaudeCreditsOptions) {
    const keys = opts.keys ?? defaultKeys();
    this.states = keys.map(({ label, apiKey }) => newKeyState(label, apiKey));
    const subscriptionApiKey = opts.subscriptionApiKey ?? (process.env.CLAUDE_CLI_API_KEY || "").trim();
    this.subscription = subscriptionApiKey ? newKeyState("subscription", subscriptionApiKey) : null;
    const geminiApiKey = opts.geminiApiKey ?? (process.env.GEMINI_FALLBACK_API_KEY || "").trim();
    this.gemini = geminiApiKey ? newKeyState(GEMINI_LABEL, geminiApiKey) : null;
    this.geminiMonthlyCapUsd = opts.geminiMonthlyCapUsd ?? envNumber("GEMINI_MONTHLY_CAP_USD", 10);
    this.monthlyCapUsd = opts.monthlyCapUsd ?? envNumber("CLAUDE_CREDIT_KEY_MONTHLY_CAP_USD", 90);
    this.exhaustedRetryMs = opts.exhaustedRetryMs ?? envNumber("CLAUDE_CREDIT_EXHAUSTED_RETRY_MIN", 360) * 60_000;
    this.store = opts.store;
    this.now = opts.now ?? Date.now;
    // Rotation is the retry strategy: one attempt per key and no subscription retry.
    this.makeClient =
      opts.makeClient ??
      ((apiKey, baseURL) => new Anthropic({ apiKey, ...(baseURL ? { baseURL, authToken: null } : {}), maxRetries: 0 }));
  }

  /** Whether any provider is configured (its keys may still be resting). */
  get configured(): boolean {
    return this.states.length > 0 || this.subscription !== null || this.gemini !== null;
  }

  private month(): string {
    return new Date(this.now()).toISOString().slice(0, 7);
  }

  /** Spend per key this month, or null when it can't be read (fail closed). */
  private async monthSpend(): Promise<Record<string, number> | null> {
    const month = this.month();
    if (month === this.spendMonth && this.now() < this.spendExpiry) return this.spend;
    if (this.now() < this.spendFailUntil) return null;
    try {
      this.spend = await this.store.spendByKey(month);
      this.spendMonth = month;
      this.spendExpiry = this.now() + 60_000;
      return this.spend;
    } catch (error: any) {
      this.spendFailUntil = this.now() + 60_000;
      console.warn("[ClaudeCredits] usage read failed, AI paused for 60 s:", error?.message || error);
      return null;
    }
  }

  private rest(state: KeyState, ms: number, reason: string): void {
    const wasResting = state.restUntil > this.now();
    state.restUntil = this.now() + ms;
    state.restReason = reason;
    if (!wasResting) console.warn(`[ClaudeCredits] key ${state.key.label} resting ${Math.round(ms / 60_000)} min: ${reason}`);
  }

  private candidates(spend: Record<string, number>): KeyState[] {
    const n = this.states.length;
    const out: KeyState[] = [];
    for (let i = 0; i < n; i++) {
      const s = this.states[(this.cursor + i) % n];
      if (s.restUntil > this.now()) continue;
      if (this.monthlyCapUsd > 0 && (spend[s.key.label] || 0) >= this.monthlyCapUsd) continue;
      out.push(s);
    }
    this.cursor = (this.cursor + 1) % Math.max(1, n);
    return out;
  }

  /**
   * Rest the key when the error is specific to it (out of credits, rejected,
   * rate limited). True means "try the next key"; false means the error would
   * hit every key, so the caller gives up.
   */
  private restForError(state: KeyState, error: any): boolean {
    const kind = classifyClaudeError(error);
    if (kind === "credits") {
      const until = regainAccessAt(error);
      if (until && until > this.now()) this.rest(state, until - this.now(), `usage limit until ${new Date(until).toISOString()}`);
      else this.rest(state, this.exhaustedRetryMs, "out of credits");
      return true;
    }
    if (kind === "auth") {
      this.rest(state, 60 * 60_000, `rejected (${error?.status})`);
      return true;
    }
    if (kind === "rate") {
      this.rest(state, retryAfterMs(error) ?? 60_000, "rate limited");
      return true;
    }
    return false;
  }

  /** Counts paid calls against the key's monthly cap and stores every usage row (fire and forget). */
  private recordUsage(
    state: KeyState,
    feature: string,
    model: string,
    usage: { inputTokens: number; outputTokens: number }
  ): number {
    const subscription = state === this.subscription;
    const costUsd = subscription ? 0 : estimateClaudeCost(model, usage.inputTokens, usage.outputTokens);
    if (!subscription) this.spend[state.key.label] = (this.spend[state.key.label] || 0) + costUsd;
    this.store
      .record({ month: this.month(), key: state.key.label, feature, model, ...usage, costUsd })
      .catch((error: any) => console.warn("[ClaudeCredits] usage write failed:", error?.message || error));
    return costUsd;
  }

  /** Bills what a call that failed half-way had already used. */
  private recordPartial(state: KeyState, feature: string, askedModel: string, partial: any): void {
    const usage = sumUsage(partial?.usage);
    if (usage.inputTokens || usage.outputTokens) this.recordUsage(state, feature, partial.model || currentClaudeModel(askedModel), usage);
  }

  /** Whether Gemini is neither resting nor over its monthly cap. Unreadable spend counts as over it. */
  private async geminiCanServe(state: KeyState): Promise<boolean> {
    if (state.restUntil > this.now()) return false;
    if (this.geminiMonthlyCapUsd <= 0) return true;
    const spend = await this.monthSpend();
    return spend !== null && (spend[GEMINI_LABEL] || 0) < this.geminiMonthlyCapUsd;
  }

  private clientOf(state: KeyState): CreditClient {
    if (state === this.gemini) return (state.client ??= geminiClient(state.key.apiKey) as unknown as CreditClient);
    return (state.client ??= this.makeClient(
      state.key.apiKey,
      state === this.subscription ? "https://claude-api.checkleaked.com" : undefined
    ));
  }

  /**
   * Runs one call on the eligible credit keys, then once on the subscription,
   * then once on Gemini.
   * Response verdicts (refusal, truncation, an answer already streaming) keep
   * their existing meaning and are never replayed on another provider.
   */
  private async onFirstAble<T>(feature: string, call: (state: KeyState) => Promise<T>): Promise<T> {
    if (!this.configured) throw new ClaudeCallError("unconfigured");
    let failure = new ClaudeCallError("unavailable", "no key available");
    const spend = this.states.length && this.monthlyCapUsd > 0 ? await this.monthSpend() : {};
    if (spend) {
      for (const state of this.candidates(spend)) {
        try {
          return await call(state);
        } catch (error: any) {
          if (error instanceof ClaudeCallError) throw error;
          if (this.restForError(state, error)) continue;
          const kind = classifyClaudeError(error);
          const message = String(error?.message || error);
          console.warn(`[ClaudeCredits] ${feature} failed on ${state.key.label} (${kind}):`, message.slice(0, 300));
          failure = new ClaudeCallError("error", message.slice(0, 200));
          if (kind === "fatal") throw failure;
          break;
        }
      }
    }
    if (this.subscription) {
      try {
        return await call(this.subscription);
      } catch (error: any) {
        if (error instanceof ClaudeCallError) throw error;
        console.warn(
          `[ClaudeCredits] ${feature} failed on subscription:`,
          String(error?.message || error).slice(0, 300)
        );
        if (classifyClaudeError(error) === "fatal") throw failure;
      }
    }
    if (this.gemini && (await this.geminiCanServe(this.gemini))) {
      try {
        return await call(this.gemini);
      } catch (error: any) {
        if (error instanceof ClaudeCallError) throw error;
        this.restForError(this.gemini, error);
        console.warn(`[ClaudeCredits] ${feature} failed on Gemini:`, String(error?.message || error).slice(0, 300));
      }
    }
    throw failure;
  }

  /**
   * One structured-output call on the first key that can take it. Throws
   * ClaudeCallError when no answer comes back.
   */
  async generateJson<T>(req: ClaudeJsonRequest): Promise<ClaudeJsonResult<T>> {
    return this.onFirstAble(req.feature, async (state) => {
      const client = this.clientOf(state);
      const response: any = await withClaudeModel(client, req.model, (model) =>
        client.beta.messages.create(
          buildClaudeParams({ ...req, model }) as any,
          req.timeoutMs ? { timeout: req.timeoutMs } : undefined
        )
      ).catch((error: any) => {
        this.recordPartial(state, req.feature, req.model, error?.partialMessage);
        throw error;
      });

      const usage = sumUsage(response.usage);
      const model: string = response.model || currentClaudeModel(req.model);
      // Billed whatever came back: record before any early exit.
      const costUsd = this.recordUsage(state, req.feature, model, usage);

      if (response.stop_reason === "refusal") throw new ClaudeCallError("refused");
      if (response.stop_reason === "max_tokens") throw new ClaudeCallError("truncated");
      if (response.stop_reason === "schema_enforcement_failed") throw new ClaudeCallError("invalid", "answer did not match the schema");
      const text = (response.content || [])
        .filter((b: any) => b?.type === "text")
        .map((b: any) => b.text)
        .join("")
        .trim();
      try {
        return { data: JSON.parse(text) as T, model, key: state.key.label, ...usage, costUsd };
      } catch {
        throw new ClaudeCallError("invalid", "answer was not JSON");
      }
    });
  }

  /**
   * One streamed Messages call on the first key that can take it. A key that
   * fails before the first stream event rotates to the next one; once events
   * have flowed the error is surfaced, because the caller has already been
   * shown part of the answer. Aborting through `signal` records the tokens
   * streamed so far and throws ClaudeCallError("aborted"). The caller reads
   * `message.stop_reason`.
   */
  async streamMessage(req: ClaudeStreamRequest): Promise<ClaudeStreamResult> {
    return this.onFirstAble(req.feature, async (state) => {
      let stream: any;
      let started = false;
      let message: any;
      try {
        const client = this.clientOf(state);
        // The SDK validates `timeout` whenever the key is present, so leave it out rather than pass undefined.
        const options = req.timeoutMs ? { signal: req.signal, timeout: req.timeoutMs } : { signal: req.signal };
        message = await withClaudeModel(client, String(req.body.model), (model) => {
          stream = client.beta.messages.stream({ ...req.body, model } as any, options);
          stream.on("streamEvent", () => {
            started = true;
          });
          stream.on("text", (delta: string) => req.onText?.(delta));
          return stream.finalMessage();
        });
      } catch (error: any) {
        this.recordPartial(state, req.feature, String(req.body.model), stream?.currentMessage);
        if (req.signal?.aborted || error?.name === "APIUserAbortError") throw new ClaudeCallError("aborted");
        if (!started) throw error;
        console.warn(
          `[ClaudeCredits] ${req.feature} failed on ${state.key.label}:`,
          String(error?.message || error).slice(0, 300)
        );
        throw new ClaudeCallError("error", String(error?.message || error).slice(0, 200));
      }

      const usage = sumUsage(message.usage);
      const model: string = message.model || currentClaudeModel(String(req.body.model));
      const costUsd = this.recordUsage(state, req.feature, model, usage);
      return { message, key: state.key.label, model, ...usage, cacheReadTokens: message.usage?.cache_read_input_tokens || 0, costUsd };
    });
  }
}
