/**
 * Signed, single-use confirm tokens for the site assistant.
 *
 * When the chat proposes a config change or a deletion, the server signs the
 * exact tool name, arguments and user id into a short-lived token. Only
 * `POST /api/assistant/confirm {token}` executes it, and only once: the jti is
 * burned with Redis `SET NX` (an in-memory set stands in when Redis is down).
 *
 * Pure module: Node `crypto` only, no `server-only`, no `@/` imports. The Redis
 * client is injected as a getter so tests need none.
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export interface ConfirmPayload {
  jti: string;
  userId: string;
  tool: string;
  args: unknown;
  exp: number;
}

export type VerifyResult =
  | { ok: true; payload: ConfirmPayload }
  | { ok: false; error: "malformed" | "bad_signature" | "expired" };

/** How long a Confirm card stays valid. */
export const CONFIRM_TTL_MS = 5 * 60 * 1000;
/** Longest token we will even hash; real ones are a few hundred bytes. */
export const MAX_TOKEN_CHARS = 8192;
const KEY_CONTEXT = "assistant-confirm";
const REDIS_PREFIX = "siteai:confirm:";

/** Signing key derived from the app secret, so AUTH_SECRET itself never signs tokens directly. */
export function confirmKey(authSecret: string): Buffer {
  return createHmac("sha256", authSecret).update(KEY_CONTEXT).digest();
}

function sign(part: string, key: Buffer): string {
  return createHmac("sha256", key).update(part).digest("base64url");
}

export function signConfirm(
  input: { userId: string; tool: string; args: unknown },
  key: Buffer,
  now: number = Date.now(),
): { token: string; jti: string; expiresAt: number } {
  const jti = randomUUID();
  const expiresAt = now + CONFIRM_TTL_MS;
  const payload: ConfirmPayload = { jti, userId: input.userId, tool: input.tool, args: input.args, exp: expiresAt };
  const part = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: `${part}.${sign(part, key)}`, jti, expiresAt };
}

function isPayload(v: unknown): v is ConfirmPayload {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.jti === "string" && p.jti.length > 0 &&
    typeof p.userId === "string" &&
    typeof p.tool === "string" &&
    typeof p.exp === "number" && Number.isFinite(p.exp)
  );
}

/**
 * Never throws. The signature is checked (constant time) before the body is
 * parsed or `exp` is read, so nothing in an unsigned token is ever trusted.
 */
export function verifyConfirm(token: string, key: Buffer, now: number = Date.now()): VerifyResult {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_CHARS) return { ok: false, error: "malformed" };
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".") || dot === token.length - 1) return { ok: false, error: "malformed" };
  const part = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(part, key));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, error: "bad_signature" };

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "malformed" };
  }
  if (!isPayload(payload)) return { ok: false, error: "malformed" };
  if (now > payload.exp) return { ok: false, error: "expired" };
  return { ok: true, payload };
}

/** `consume` resolves true only the first time a jti is seen within its ttl. */
export interface JtiStore {
  consume(jti: string, ttlSec: number): Promise<boolean>;
}

/** Process-local store: jti to expiry time, expired entries pruned on every call. */
export function memoryJtiStore(now: () => number = Date.now): JtiStore {
  const seen = new Map<string, number>();
  return {
    async consume(jti, ttlSec) {
      const t = now();
      for (const [id, until] of seen) if (until <= t) seen.delete(id);
      if (seen.has(jti)) return false;
      seen.set(jti, t + ttlSec * 1000);
      return true;
    },
  };
}

export interface RedisLike {
  set(key: string, value: string, ...args: (string | number)[]): Promise<string | null>;
}

/**
 * `SET siteai:confirm:<jti> 1 EX <ttl> NX`: "OK" means first use, null means it
 * already existed. No client, or any failure, uses the fallback so a Redis
 * outage degrades to per-process single use instead of blocking confirms.
 *
 * A jti Redis accepts is also burnt in the fallback, so the two never disagree
 * in this process: a later call that falls back (Redis slow or down) finds it
 * used, and a jti the fallback burnt while Redis was down is refused even
 * though Redis itself never saw it.
 */
export function redisJtiStore(redis: () => RedisLike | null, fallback: JtiStore): JtiStore {
  return {
    async consume(jti, ttlSec) {
      let accepted: boolean;
      try {
        const client = redis();
        if (!client) return fallback.consume(jti, ttlSec);
        accepted = (await client.set(REDIS_PREFIX + jti, "1", "EX", ttlSec, "NX")) === "OK";
      } catch {
        return fallback.consume(jti, ttlSec);
      }
      return accepted && (await fallback.consume(jti, ttlSec));
    },
  };
}
