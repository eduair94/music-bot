import { type AiAccess, aiAccess, consumeQuota, type QuotaBucket, refundQuota } from "../../../services/ai/aiAccess";
import { TokenBucket } from "../../../utils/tokenBucket";
import { type CharacterLimits, characterLimits } from "./logic";

/**
 * Who may ask the AI for what, how often. Three layers, cheapest first:
 *  1. one request at a time per member (a double click doesn't pay twice);
 *  2. short bursts per member and per server (in memory, per process);
 *  3. daily quotas per server, per member and, for images, for the whole
 *     fleet: the AiQuota counters the AI DJ already uses (services/ai/aiAccess.ts),
 *     atomic across bot instances and refunded when a call gives nothing.
 * The bot owner skips the daily quotas, not the burst limits.
 */

export type UseKind = "chat" | "image";
export type QuotaRefusal = "busy" | "slowdown" | "server" | "member" | "fleet";

/** Token buckets per key, the oldest dropped past `max` keys. */
export class BurstGate {
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(
    private readonly capacity: number,
    private readonly periodMs: number,
    private readonly max = 5000,
    private readonly now: () => number = Date.now
  ) {}

  take(key: string): boolean {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = new TokenBucket(this.capacity, this.periodMs, this.now);
      this.buckets.set(key, bucket);
      while (this.buckets.size > this.max) this.buckets.delete(this.buckets.keys().next().value as string);
    }
    return bucket.take();
  }
}

const BURSTS: Record<UseKind, { member: BurstGate; server: BurstGate }> = {
  chat: { member: new BurstGate(5, 60_000), server: new BurstGate(30, 60_000) },
  image: { member: new BurstGate(2, 120_000), server: new BurstGate(6, 300_000) }
};

const inFlight = new Set<string>();

/** Pure: the daily counters a use of `kind` takes, in order, and what each refusal is called. */
export function quotaSteps(
  kind: UseKind,
  limits: CharacterLimits,
  userId: string,
  guildId: string
): Array<{ bucket: QuotaBucket; scope: string; limit: number; refusal: DailyRefusal }> {
  if (kind === "chat") {
    return [
      { bucket: "chat", scope: guildId, limit: limits.chatServer, refusal: "server" },
      { bucket: "chatu", scope: userId, limit: limits.chatMember, refusal: "member" }
    ];
  }
  return [
    { bucket: "image", scope: guildId, limit: limits.imageServer, refusal: "server" },
    { bucket: "imageu", scope: userId, limit: limits.imageMember, refusal: "member" },
    { bucket: "imagefleet", scope: "all", limit: limits.imageFleet, refusal: "fleet" }
  ];
}

/** A request in progress; release it when it's over (answered or failed), in a finally. */
export interface Slot {
  release(): void;
}

/**
 * Layers 1 and 2, in memory and synchronous, so they can answer privately
 * before the interaction is deferred: one request at a time per member, and
 * the short burst limits.
 */
export function reserveSlot(kind: UseKind, userId: string, guildId: string): Slot | "busy" | "slowdown" {
  const flightKey = `${kind}:${userId}`;
  if (inFlight.has(flightKey)) return "busy";
  if (!BURSTS[kind].member.take(userId) || !BURSTS[kind].server.take(guildId)) return "slowdown";
  inFlight.add(flightKey);
  return { release: () => void inFlight.delete(flightKey) };
}

export interface Allowance {
  access: AiAccess;
  limits: CharacterLimits;
  /** Give the uses back: the member got nothing. */
  refund(): Promise<void>;
}

export type DailyRefusal = Extract<QuotaRefusal, "server" | "member" | "fleet">;
export type AllowanceResult = { ok: true; allowance: Allowance } | { ok: false; reason: DailyRefusal; access: AiAccess; limits: CharacterLimits };

/** Layer 3: one use from each of today's counters, or the first one that is full (the others are given back). */
export async function takeDailyQuota(kind: UseKind, userId: string, guildId: string): Promise<AllowanceResult> {
  const access = await aiAccess(userId, guildId);
  const limits = characterLimits(access);
  const taken: Array<{ bucket: QuotaBucket; scope: string }> = [];
  const refund = async () => {
    await Promise.all(taken.map((t) => refundQuota(t.bucket, t.scope, access)));
  };
  for (const step of quotaSteps(kind, limits, userId, guildId)) {
    if (!(await consumeQuota(step.bucket, step.scope, step.limit))) {
      await refund();
      return { ok: false, reason: step.refusal, access, limits };
    }
    taken.push(step);
  }
  return { ok: true, allowance: { access, limits, refund } };
}
