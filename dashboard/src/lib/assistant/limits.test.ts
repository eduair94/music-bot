import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConcurrencyGate,
  DailyBudget,
  checkTurnLimits,
  clientIp,
  memoryCounterStore,
  redisCounterStore,
  utcDayStart,
  type RedisCounterLike,
} from "./limits";

const rate = { anonPer10Min: 2, userPer10Min: 3, userPerDay: 5, globalPerHour: 100 };
const TEN_MIN = 600_000;

afterEach(() => vi.restoreAllMocks());

describe("checkTurnLimits", () => {
  it("limits anonymous visitors per IP in 10-minute windows", async () => {
    let t = 0;
    const store = memoryCounterStore(() => t);
    expect(await checkTurnLimits(store, { userId: null, ip: "1.1.1.1" }, rate, t)).toEqual({ ok: true });
    await checkTurnLimits(store, { userId: null, ip: "1.1.1.1" }, rate, t);
    expect(await checkTurnLimits(store, { userId: null, ip: "1.1.1.1" }, rate, 60_000)).toEqual({
      ok: false,
      code: "rate_limited",
      retryAfterSec: 540,
    });
    expect((await checkTurnLimits(store, { userId: null, ip: "2.2.2.2" }, rate, 60_000)).ok).toBe(true);
    t = 600_000;
    expect((await checkTurnLimits(store, { userId: null, ip: "1.1.1.1" }, rate, 600_000)).ok).toBe(true);
  });

  it("counts a turn once more for each image it carries", async () => {
    const store = memoryCounterStore(() => 0);
    const who = { userId: "42", ip: "3.3.3.3" };
    expect((await checkTurnLimits(store, who, rate, 0, 3)).ok).toBe(true);
    expect((await checkTurnLimits(store, who, rate, 0)).ok).toBe(false);
    expect((await checkTurnLimits(store, { userId: "43", ip: "3.3.3.3" }, rate, 0, 4)).ok).toBe(false);
  });

  it("applies the 10-minute cap to signed-in members", async () => {
    const store = memoryCounterStore(() => 0);
    const who = { userId: "42", ip: "3.3.3.3" };
    for (let i = 0; i < 3; i++) expect((await checkTurnLimits(store, who, rate, 0)).ok).toBe(true);
    expect(await checkTurnLimits(store, who, rate, 0)).toEqual({ ok: false, code: "rate_limited", retryAfterSec: 600 });
  });

  it("applies the daily cap to signed-in members", async () => {
    let t = 0;
    const store = memoryCounterStore(() => t);
    const who = { userId: "42", ip: "3.3.3.3" };
    // Five turns, one per 10-minute window of the same UTC day: each window cap (3) is fine.
    for (let i = 0; i < 5; i++) {
      t = i * TEN_MIN;
      expect(await checkTurnLimits(store, who, rate, t)).toEqual({ ok: true });
    }
    // The sixth is in a fresh 10-minute window but over the daily cap.
    t = 5 * TEN_MIN;
    expect(await checkTurnLimits(store, who, rate, t)).toEqual({
      ok: false,
      code: "rate_limited",
      retryAfterSec: 86_400 - 5 * 600,
    });
    // Another member is unaffected, and the counter resets at the next UTC day.
    expect((await checkTurnLimits(store, { userId: "43", ip: "3.3.3.3" }, rate, t)).ok).toBe(true);
    t = 86_400_000;
    expect((await checkTurnLimits(store, who, rate, t)).ok).toBe(true);
  });

  it("caps site-wide traffic per hour, for anonymous and signed-in turns alike", async () => {
    const store = memoryCounterStore(() => 0);
    const tight = { ...rate, globalPerHour: 2 };
    expect((await checkTurnLimits(store, { userId: null, ip: "a" }, tight, 0)).ok).toBe(true);
    expect((await checkTurnLimits(store, { userId: "1", ip: "b" }, tight, 0)).ok).toBe(true);
    expect(await checkTurnLimits(store, { userId: "2", ip: "c" }, tight, 1_000)).toEqual({
      ok: false,
      code: "rate_limited",
      retryAfterSec: 3599,
    });
    expect((await checkTurnLimits(store, { userId: null, ip: "d" }, tight, 3_600_000)).ok).toBe(true);
  });

  it("never reports a retry shorter than one second", async () => {
    const store = memoryCounterStore(() => 0);
    const who = { userId: null, ip: "1.1.1.1" };
    await checkTurnLimits(store, who, rate, 0);
    await checkTurnLimits(store, who, rate, 0);
    expect(await checkTurnLimits(store, who, rate, TEN_MIN - 1)).toEqual({ ok: false, code: "rate_limited", retryAfterSec: 1 });
  });

  it("does not spend the daily or site-wide quota on a turn refused by an earlier counter", async () => {
    const store = memoryCounterStore(() => 0);
    const incr = vi.spyOn(store, "incr");
    const who = { userId: "42", ip: "3.3.3.3" };
    for (let i = 0; i < 3; i++) await checkTurnLimits(store, who, rate, 0);
    incr.mockClear();
    expect((await checkTurnLimits(store, who, rate, 0)).ok).toBe(false);
    expect(incr).toHaveBeenCalledTimes(1);
    expect(incr.mock.calls[0][0]).toBe("siteai:rl:user:42:0");
  });

  it("uses the documented fixed-window keys and lifetimes", async () => {
    const calls: Array<[string, number]> = [];
    const store = {
      incr: async (k: string, s: number) => {
        calls.push([k, s]);
        return 1;
      },
    };
    const now = 3 * TEN_MIN + 5;
    await checkTurnLimits(store, { userId: "42", ip: "9.9.9.9" }, rate, now);
    await checkTurnLimits(store, { userId: null, ip: "9.9.9.9" }, rate, now);
    expect(calls).toEqual([
      ["siteai:rl:user:42:3", 600],
      ["siteai:rl:userday:42:0", 86_400],
      ["siteai:rl:global:all:0", 3_600],
      ["siteai:rl:anon:9.9.9.9:3", 600],
      ["siteai:rl:global:all:0", 3_600],
    ]);
  });
});

describe("memoryCounterStore", () => {
  it("counts per key and expires a key windowSec after its first increment", async () => {
    let t = 0;
    const store = memoryCounterStore(() => t);
    expect(await store.incr("k", 10)).toBe(1);
    t = 9_999;
    expect(await store.incr("k", 10)).toBe(2);
    expect(await store.incr("other", 10)).toBe(1);
    t = 10_000;
    expect(await store.incr("k", 10)).toBe(1);
  });

  it("drops its oldest counters instead of growing without bound", async () => {
    const store = memoryCounterStore(() => 0);
    await store.incr("first", 3600);
    for (let i = 0; i < 100_000; i++) await store.incr(`flood:${i}`, 3600);
    expect(await store.incr("first", 3600)).toBe(1); // evicted, so it restarts
    expect(await store.incr("flood:99999", 3600)).toBe(2); // recent entries survive
  });
});

describe("redisCounterStore", () => {
  it("keeps limiting when Redis throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = redisCounterStore(
      () =>
        ({
          multi: () => {
            throw new Error("down");
          },
        }) as never,
      memoryCounterStore(),
    );
    for (let i = 0; i < 2; i++) await checkTurnLimits(store, { userId: null, ip: "x" }, rate, 0);
    expect((await checkTurnLimits(store, { userId: null, ip: "x" }, rate, 0)).ok).toBe(false);
  });

  it("runs INCR then EXPIRE NX in one transaction and returns the count", async () => {
    const log: unknown[][] = [];
    const redis: RedisCounterLike = {
      multi() {
        const m = {
          incr: (k: string) => (log.push(["incr", k]), m),
          expire: (k: string, s: number, mode: "NX") => (log.push(["expire", k, s, mode]), m),
          exec: async () => {
            log.push(["exec"]);
            return [[null, 7], [null, 0]] as [Error | null, unknown][];
          },
        };
        return m;
      },
    };
    const store = redisCounterStore(() => redis, memoryCounterStore());
    expect(await store.incr("siteai:rl:anon:1.1.1.1:3", 600)).toBe(7);
    expect(log).toEqual([
      ["incr", "siteai:rl:anon:1.1.1.1:3"],
      ["expire", "siteai:rl:anon:1.1.1.1:3", 600, "NX"],
      ["exec"],
    ]);
  });

  it("uses the fallback when there is no client, exec returns null or a command errors", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fake = (exec: () => Promise<[Error | null, unknown][] | null>): RedisCounterLike => ({
      multi() {
        const m = { incr: () => m, expire: () => m, exec };
        return m;
      },
    });
    const none = redisCounterStore(() => null, memoryCounterStore());
    expect(await none.incr("a", 60)).toBe(1);
    expect(await none.incr("a", 60)).toBe(2);
    const nul = redisCounterStore(() => fake(async () => null), memoryCounterStore());
    expect(await nul.incr("a", 60)).toBe(1);
    const incrErr = redisCounterStore(() => fake(async () => [[new Error("OOM"), undefined], [null, 0]]), memoryCounterStore());
    expect(await incrErr.incr("a", 60)).toBe(1);
    // Redis < 7 rejects EXPIRE NX: the key would never expire, so do not trust it.
    const expireErr = redisCounterStore(() => fake(async () => [[null, 4], [new Error("syntax"), undefined]]), memoryCounterStore());
    expect(await expireErr.incr("a", 60)).toBe(1);
    const rejects = redisCounterStore(() => fake(() => Promise.reject(new Error("conn"))), memoryCounterStore());
    expect(await rejects.incr("a", 60)).toBe(1);
  });

  it("warns at most once a minute", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let t = 0;
    const store = redisCounterStore(() => null, memoryCounterStore(), () => t);
    await store.incr("a", 60);
    await store.incr("a", 60);
    t = 59_999;
    await store.incr("a", 60);
    expect(warn).toHaveBeenCalledTimes(1);
    t = 60_000;
    await store.incr("a", 60);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("clientIp", () => {
  it("reads the client IP from Cloudflare first", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("9.9.9.9");
    expect(clientIp(new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientIp(new Headers())).toBe("unknown");
  });

  it("trims, skips blanks and bounds the length", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "  ", "x-forwarded-for": " 1.1.1.1 ,2.2.2.2" }))).toBe("1.1.1.1");
    expect(clientIp(new Headers({ "x-forwarded-for": " , 2.2.2.2" }))).toBe("unknown");
    expect(clientIp(new Headers({ "cf-connecting-ip": "a".repeat(500) })).length).toBe(64);
  });
});

describe("ConcurrencyGate", () => {
  it("caps concurrent chats", () => {
    const gate = new ConcurrencyGate(1);
    expect(gate.tryEnter()).toBe(true);
    expect(gate.tryEnter()).toBe(false);
    gate.leave();
    expect(gate.tryEnter()).toBe(true);
  });

  it("tracks active chats and never goes negative", () => {
    const gate = new ConcurrencyGate(2);
    gate.tryEnter();
    gate.tryEnter();
    expect(gate.active).toBe(2);
    gate.leave();
    gate.leave();
    gate.leave();
    expect(gate.active).toBe(0);
    expect(gate.tryEnter()).toBe(true);
    expect(gate.tryEnter()).toBe(true);
    expect(gate.tryEnter()).toBe(false);
  });
});

describe("DailyBudget", () => {
  it("fails the daily budget closed and caches reads for 60 s", async () => {
    let t = 0;
    let calls = 0;
    const b = new DailyBudget(
      async () => {
        calls++;
        return 2.5;
      },
      () => 3,
      () => t,
    );
    expect(await b.allows()).toBe(true);
    t = 59_000;
    await b.allows();
    expect(calls).toBe(1);
    const broken = new DailyBudget(
      async () => {
        throw new Error("mongo");
      },
      () => 3,
      () => 0,
    );
    expect(await broken.allows()).toBe(false);
  });

  it("refuses once spend reaches the limit, re-reading after 60 s", async () => {
    let t = 0;
    let spend = 2.5;
    const b = new DailyBudget(async () => spend, () => 3, () => t);
    expect(await b.allows()).toBe(true);
    spend = 3;
    expect(await b.allows()).toBe(true); // still the cached read
    t = 60_000;
    expect(await b.allows()).toBe(false);
  });

  it("honours a changed limit without re-reading", async () => {
    let limit = 3;
    let calls = 0;
    const b = new DailyBudget(
      async () => {
        calls++;
        return 2.5;
      },
      () => limit,
      () => 0,
    );
    expect(await b.allows()).toBe(true);
    limit = 2;
    expect(await b.allows()).toBe(false);
    expect(calls).toBe(1);
  });

  it("retries a failed read only after 60 s", async () => {
    let t = 0;
    let calls = 0;
    let fail = true;
    const b = new DailyBudget(
      async () => {
        calls++;
        if (fail) throw new Error("mongo");
        return 0;
      },
      () => 3,
      () => t,
    );
    expect(await b.allows()).toBe(false);
    fail = false;
    t = 59_999;
    expect(await b.allows()).toBe(false);
    expect(calls).toBe(1);
    t = 60_000;
    expect(await b.allows()).toBe(true);
    expect(calls).toBe(2);
  });

  it("fails closed when the reader throws synchronously", async () => {
    const b = new DailyBudget(
      () => {
        throw new Error("sync");
      },
      () => 3,
      () => 0,
    );
    expect(await b.allows()).toBe(false);
  });

  it("shares one read between concurrent callers", async () => {
    let calls = 0;
    const b = new DailyBudget(
      async () => {
        calls++;
        await Promise.resolve();
        return 0;
      },
      () => 3,
      () => 0,
    );
    expect(await Promise.all([b.allows(), b.allows(), b.allows()])).toEqual([true, true, true]);
    expect(calls).toBe(1);
  });

  it("fails closed when the spend read hangs, after 3 s (final review N)", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const b = new DailyBudget(
        () => {
          calls++;
          return new Promise<number>(() => {});
        },
        () => 3,
        () => 0,
      );
      let verdict: boolean | null = null;
      const pending = b.allows().then((v) => (verdict = v));
      await vi.advanceTimersByTimeAsync(2_999);
      expect(verdict).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(verdict).toBe(false);
      // Counted as a failed read: cached like one, not re-read on every chat.
      expect(await b.allows()).toBe(false);
      expect(calls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes the read timeout from the constructor", async () => {
    vi.useFakeTimers();
    try {
      const b = new DailyBudget(() => new Promise<number>(() => {}), () => 3, () => 0, 50);
      const pending = b.allows();
      await vi.advanceTimersByTimeAsync(50);
      expect(await pending).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-reads when the UTC day rolls over inside the cache window", async () => {
    let t = Date.parse("2026-11-28T23:59:30Z");
    let spend = 3;
    const b = new DailyBudget(async () => spend, () => 3, () => t);
    expect(await b.allows()).toBe(false);
    spend = 0;
    t = Date.parse("2026-11-29T00:00:10Z");
    expect(await b.allows()).toBe(true);
  });
});

describe("utcDayStart", () => {
  it("starts the UTC day at midnight UTC", () => {
    expect(utcDayStart(Date.parse("2026-11-28T23:59:00-03:00")).toISOString()).toBe("2026-11-29T00:00:00.000Z");
  });
});
