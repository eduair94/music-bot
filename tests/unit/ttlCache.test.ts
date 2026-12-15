import { describe, expect, it, vi } from "vitest";
import { TtlCache } from "../../utils/ttlCache";

describe("TtlCache", () => {
  it("keeps a value for its time to live", () => {
    let now = 0;
    const cache = new TtlCache<string>(1000, 10, () => now);
    cache.set("a", "x");
    now = 999;
    expect(cache.get("a")).toBe("x");
    now = 1000;
    expect(cache.get("a")).toBeUndefined();
  });

  it("keeps a value for its own time when one is given, also through remember", async () => {
    let now = 0;
    const cache = new TtlCache<string | null>(1000, 10, () => now);
    cache.set("short", "x", 100);
    await cache.remember("miss", async () => null, (value) => (value === null ? 50 : 1000));
    await cache.remember("hit", async () => "y", (value) => (value === null ? 50 : 1000));
    now = 60;
    expect(cache.get("miss")).toBeUndefined();
    expect(cache.get("short")).toBe("x");
    now = 100;
    expect(cache.get("short")).toBeUndefined();
    expect(cache.get("hit")).toBe("y");
  });

  it("drops the oldest entry past its size", () => {
    const cache = new TtlCache<number>(1000, 2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("c")).toBe(3);
  });

  it("loads once for callers asking at the same time, and does not keep failures", async () => {
    const cache = new TtlCache<number>(1000);
    const load = vi.fn(async () => 7);
    expect(await Promise.all([cache.remember("k", load), cache.remember("k", load)])).toEqual([7, 7]);
    expect(load).toHaveBeenCalledTimes(1);

    const failing = vi.fn(async () => Promise.reject(new Error("down")));
    await expect(cache.remember("f", failing)).rejects.toThrow("down");
    await expect(cache.remember("f", failing)).rejects.toThrow("down");
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("lets a slow load finish for the next caller after one gave up waiting", async () => {
    const cache = new TtlCache<string>(1000);
    let finish!: (v: string) => void;
    const slow = cache.remember("k", () => new Promise<string>((r) => (finish = r)));
    expect(cache.peek("k")).toBeUndefined();
    finish("done");
    await slow;
    expect(cache.peek("k")).toBe("done");
  });
});
