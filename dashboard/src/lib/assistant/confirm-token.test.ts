import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { confirmKey, memoryJtiStore, redisJtiStore, signConfirm, verifyConfirm } from "./confirm-token";

const key = confirmKey("secret");

/** Signs an arbitrary body with the real key, so payload-shape checks run behind a valid signature. */
function signRaw(body: string, k = key): string {
  const part = Buffer.from(body).toString("base64url");
  return `${part}.${createHmac("sha256", k).update(part).digest("base64url")}`;
}

describe("confirmKey", () => {
  it("is HMAC-SHA256(AUTH_SECRET, 'assistant-confirm'), deterministic per secret", () => {
    expect(confirmKey("secret").equals(createHmac("sha256", "secret").update("assistant-confirm").digest())).toBe(true);
    expect(confirmKey("secret").equals(confirmKey("secret"))).toBe(true);
    expect(confirmKey("secret").equals(confirmKey("other"))).toBe(false);
  });
});

describe("signConfirm / verifyConfirm", () => {
  it("verifies its own token and returns the payload", () => {
    const { token } = signConfirm({ userId: "u1", tool: "update_settings", args: { maxVolume: 80 } }, key, 1000);
    expect(verifyConfirm(token, key, 2000)).toMatchObject({ ok: true, payload: { userId: "u1", tool: "update_settings", args: { maxVolume: 80 }, exp: 301000 } });
  });

  it("returns a fresh uuid jti, the expiry and a base64url body.signature token", () => {
    const a = signConfirm({ userId: "u1", tool: "t", args: {} }, key, 1000);
    const b = signConfirm({ userId: "u1", tool: "t", args: {} }, key, 1000);
    expect(a.jti).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a.jti).not.toBe(b.jti);
    expect(a.expiresAt).toBe(301000);
    expect(a.token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const r = verifyConfirm(a.token, key, 1000);
    expect(r.ok && r.payload.jti).toBe(a.jti);
  });

  it("defaults now to Date.now()", () => {
    const before = Date.now();
    const { expiresAt, token } = signConfirm({ userId: "u1", tool: "t", args: null }, key);
    expect(expiresAt).toBeGreaterThanOrEqual(before + 300000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 300000);
    expect(verifyConfirm(token, key).ok).toBe(true);
  });

  it("refuses expired, re-signed, tampered and garbage tokens", () => {
    const { token } = signConfirm({ userId: "u1", tool: "t", args: {} }, key, 0);
    expect(verifyConfirm(token, key, 300001)).toEqual({ ok: false, error: "expired" });
    expect(verifyConfirm(token, confirmKey("other"), 1)).toEqual({ ok: false, error: "bad_signature" });
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), args: { maxVolume: 100 } })).toString("base64url");
    expect(verifyConfirm(`${forged}.${sig}`, key, 1)).toEqual({ ok: false, error: "bad_signature" });
    expect(verifyConfirm("nope", key, 1)).toEqual({ ok: false, error: "malformed" });
  });

  it("is valid up to and including exp, expired one millisecond later", () => {
    const { token } = signConfirm({ userId: "u1", tool: "t", args: {} }, key, 0);
    expect(verifyConfirm(token, key, 300000).ok).toBe(true);
    expect(verifyConfirm(token, key, 300001)).toEqual({ ok: false, error: "expired" });
  });

  it("never trusts exp without a valid signature: a stale token under another key is bad_signature, not expired", () => {
    const { token } = signConfirm({ userId: "u1", tool: "t", args: {} }, confirmKey("other"), 0);
    expect(verifyConfirm(token, key, 10_000_000)).toEqual({ ok: false, error: "bad_signature" });
  });

  it("refuses a payload whose exp, user or tool was changed after signing", () => {
    const { token } = signConfirm({ userId: "u1", tool: "update_settings", args: {} }, key, 0);
    const [body, sig] = token.split(".");
    const original = JSON.parse(Buffer.from(body, "base64url").toString());
    for (const patch of [{ exp: 9_999_999_999 }, { userId: "u2" }, { tool: "delete_playlist" }]) {
      const forged = Buffer.from(JSON.stringify({ ...original, ...patch })).toString("base64url");
      expect(verifyConfirm(`${forged}.${sig}`, key, 1)).toEqual({ ok: false, error: "bad_signature" });
    }
  });

  it("refuses a tampered or truncated signature, of any length", () => {
    const { token } = signConfirm({ userId: "u1", tool: "t", args: {} }, key, 0);
    const [body, sig] = token.split(".");
    const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
    expect(verifyConfirm(`${body}.${flipped}`, key, 1)).toEqual({ ok: false, error: "bad_signature" });
    expect(verifyConfirm(`${body}.${sig.slice(0, -1)}`, key, 1)).toEqual({ ok: false, error: "bad_signature" });
    expect(verifyConfirm(`${body}.${sig}A`, key, 1)).toEqual({ ok: false, error: "bad_signature" });
    expect(verifyConfirm(`${body}.${"A".repeat(500)}`, key, 1)).toEqual({ ok: false, error: "bad_signature" });
  });

  it("refuses malformed input without throwing", () => {
    const malformed = [
      "", ".", "a.", ".a", "a.b.c", "a b.c", "no-dot-at-all",
      "x".repeat(20_000) + "." + "y".repeat(20_000),
      undefined, null, 42, {}, [], true,
    ];
    for (const input of malformed) {
      const r = verifyConfirm(input as unknown as string, key, 1);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(["malformed", "bad_signature"]).toContain(r.error);
    }
    expect(verifyConfirm("", key, 1)).toEqual({ ok: false, error: "malformed" });
    expect(verifyConfirm("a.b.c", key, 1)).toEqual({ ok: false, error: "malformed" });
    expect(verifyConfirm(".", key, 1)).toEqual({ ok: false, error: "malformed" });
  });

  it("refuses a correctly signed body that is not a valid payload as malformed", () => {
    const bad = [
      "not json",
      "null",
      "[]",
      '"str"',
      JSON.stringify({ jti: "j", userId: "u", tool: "t", args: {} }),
      JSON.stringify({ jti: "j", userId: "u", tool: "t", args: {}, exp: "300" }),
      JSON.stringify({ jti: "j", userId: "u", tool: "t", args: {}, exp: null }),
      JSON.stringify({ jti: 1, userId: "u", tool: "t", args: {}, exp: 300 }),
      JSON.stringify({ jti: "j", userId: 5, tool: "t", args: {}, exp: 300 }),
      JSON.stringify({ jti: "j", userId: "u", tool: ["t"], args: {}, exp: 300 }),
      JSON.stringify({ jti: "", userId: "u", tool: "t", args: {}, exp: 300 }),
    ];
    for (const body of bad) {
      expect(verifyConfirm(signRaw(body), key, 1)).toEqual({ ok: false, error: "malformed" });
    }
    expect(verifyConfirm(signRaw(JSON.stringify({ jti: "j", userId: "u", tool: "t", args: { a: 1 }, exp: 300 })), key, 1)).toMatchObject({ ok: true });
  });
});

describe("memoryJtiStore", () => {
  it("consumes a jti once per ttl window and treats ids independently", async () => {
    let t = 0;
    const store = memoryJtiStore(() => t);
    expect(await store.consume("a", 10)).toBe(true);
    expect(await store.consume("a", 10)).toBe(false);
    expect(await store.consume("b", 10)).toBe(true);
    t = 9_999;
    expect(await store.consume("a", 10)).toBe(false);
  });

  it("forgets an entry once its ttl has passed and prunes expired entries", async () => {
    let t = 0;
    const store = memoryJtiStore(() => t);
    for (let i = 0; i < 50; i++) await store.consume(`j${i}`, 1);
    t = 5_000;
    expect(await store.consume("fresh", 600)).toBe(true);
    expect(await store.consume("j0", 600)).toBe(true);
    expect(await store.consume("j0", 600)).toBe(false);
  });
});

describe("redisJtiStore", () => {
  it("consumes a jti once, also when Redis is down", async () => {
    const mem = memoryJtiStore();
    const down = redisJtiStore(() => ({ set: async () => { throw new Error("ECONNREFUSED"); } }), mem);
    expect(await down.consume("j1", 600)).toBe(true);
    expect(await down.consume("j1", 600)).toBe(false);
    const up = redisJtiStore(() => ({ set: async (_k, _v, ...a) => (a.includes("NX") ? "OK" : null) }), mem);
    expect(await up.consume("j2", 600)).toBe(true);
  });

  it("runs SET siteai:confirm:<jti> 1 EX <ttl> NX", async () => {
    const calls: unknown[][] = [];
    const store = redisJtiStore(() => ({ set: async (...a: (string | number)[]) => { calls.push(a); return "OK"; } }) as never, memoryJtiStore());
    await store.consume("abc", 600);
    expect(calls).toEqual([["siteai:confirm:abc", "1", "EX", 600, "NX"]]);
  });

  it("returns false when Redis answers null (key already exists)", async () => {
    const fallback = memoryJtiStore();
    const store = redisJtiStore(() => ({ set: async () => null }), fallback);
    expect(await store.consume("j", 600)).toBe(false);
    // Redis answered, so the fallback was not consulted and still has no record of it.
    expect(await fallback.consume("j", 600)).toBe(true);
  });

  it("remembers a jti Redis accepted, so a later fallback cannot run it again (final review H)", async () => {
    let healthy = true;
    const store = redisJtiStore(
      () => ({
        set: async () => {
          if (!healthy) throw new Error("ETIMEDOUT");
          return "OK";
        },
      }),
      memoryJtiStore(),
    );
    expect(await store.consume("j", 600)).toBe(true);
    // Redis turns slow: the same token now meets the in-memory fallback, which must know it was used.
    healthy = false;
    expect(await store.consume("j", 600)).toBe(false);
    expect(await store.consume("other", 600)).toBe(true);
  });

  it("refuses a jti the fallback already used while Redis was down (final review H)", async () => {
    let healthy = false;
    const store = redisJtiStore(
      () => ({
        set: async () => {
          if (!healthy) throw new Error("ECONNREFUSED");
          return "OK";
        },
      }),
      memoryJtiStore(),
    );
    expect(await store.consume("j", 600)).toBe(true);
    // Redis is back and never saw "j": its OK alone must not run the token a second time.
    healthy = true;
    expect(await store.consume("j", 600)).toBe(false);
  });

  it("falls back to the in-memory store when there is no Redis client", async () => {
    const store = redisJtiStore(() => null, memoryJtiStore());
    expect(await store.consume("j", 600)).toBe(true);
    expect(await store.consume("j", 600)).toBe(false);
  });

  it("falls back when the Redis getter itself throws", async () => {
    const store = redisJtiStore(() => { throw new Error("boom"); }, memoryJtiStore());
    expect(await store.consume("j", 600)).toBe(true);
    expect(await store.consume("j", 600)).toBe(false);
  });
});
