import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { ApiBackoff, createReleaseSource, FreshBudget, type HttpGet } from "../../services/releases/api";

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, "..", "fixtures", "releases", name), "utf8"));
const A = "4q3ewBCX7sLwd24euuV69X";

function recorder(respond: (path: string, params: Record<string, string | number>) => { status: number; data: unknown; headers?: Record<string, string> }) {
  const calls: { path: string; params: Record<string, string | number> }[] = [];
  const get: HttpGet = async (path, params) => {
    calls.push({ path, params });
    const r = respond(path, params);
    return { status: r.status, data: r.data, headers: r.headers ?? {} };
  };
  return { calls, get };
}

describe("createReleaseSource", () => {
  it("adds cache=false on fresh calls only", async () => {
    const { calls, get } = recorder((path) => ({
      status: 200,
      data: path === "/search" ? fixture("search-artists.json") : fixture("discography-overview.json")
    }));
    const src = createReleaseSource(get);
    await src.counts(A);
    await src.searchArtists("x");
    expect(calls[0]).toMatchObject({ path: "/artist_discography_overview", params: { id: A, cache: "false" } });
    expect(calls[1].path).toBe("/search");
    expect(calls[1].params.cache).toBeUndefined();
  });

  it("searches with a short timeout when asked (autocomplete)", async () => {
    const timeouts: number[] = [];
    const src = createReleaseSource(async (_p, _q, timeoutMs) => {
      timeouts.push(timeoutMs);
      return { status: 200, data: fixture("search-artists.json"), headers: {} };
    });
    await src.searchArtists("abc", 10, 2500);
    await src.counts(A);
    expect(timeouts).toEqual([2500, 10_000]);
  });

  it("caches artist search for 10 minutes", async () => {
    const { calls, get } = recorder(() => ({ status: 200, data: fixture("search-artists.json") }));
    const src = createReleaseSource(get);
    const first = await src.searchArtists("Bad Bunny");
    const second = await src.searchArtists("bad bunny ");
    expect(first[0].name).toBe("Bad Bunny");
    expect(second).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it("throws ApiBackoff with Retry-After on 429 and 503", async () => {
    for (const status of [429, 503]) {
      const src = createReleaseSource(recorder(() => ({ status, data: {}, headers: { "retry-after": "7" } })).get);
      await expect(src.counts(A)).rejects.toBeInstanceOf(ApiBackoff);
      await expect(src.counts(A)).rejects.toMatchObject({ retryAfterMs: 7000 });
    }
  });

  it("defaults Retry-After to 5 minutes", async () => {
    const src = createReleaseSource(recorder(() => ({ status: 429, data: {} })).get);
    await expect(src.latest(A, "singles", 10)).rejects.toMatchObject({ retryAfterMs: 300_000 });
  });

  it("returns null or empty lists on 404 and other 4xx", async () => {
    const src = createReleaseSource(recorder(() => ({ status: 404, data: { error: "nope" } })).get);
    expect(await src.counts(A)).toBeNull();
    expect(await src.latest(A, "albums", 10)).toEqual([]);
    expect(await src.appearsOn(A)).toEqual([]);
    expect(await src.artist(A)).toBeNull();
    expect(await src.preRelease(A)).toBeNull();
  });

  it("asks the right list endpoint with the limit, fresh", async () => {
    const { calls, get } = recorder(() => ({ status: 200, data: fixture("artist-singles.json") }));
    const singles = await createReleaseSource(get).latest(A, "singles", 10);
    expect(singles).toHaveLength(3);
    expect(calls[0]).toMatchObject({ path: "/artist_singles", params: { id: A, limit: 10, cache: "false" } });
  });

  it("splits albumDates into chunks of 50", async () => {
    const { calls, get } = recorder(() => ({ status: 200, data: fixture("albums-batch.json") }));
    const ids = Array.from({ length: 120 }, (_, i) => String(i).padStart(22, "x"));
    const dates = await createReleaseSource(get).albumDates(ids);
    expect(calls).toHaveLength(3);
    expect(String(calls[0].params.ids).split(",")).toHaveLength(50);
    expect(dates.get("6Zk9W9Ab3CnhttW5nBOUnY")?.date).toBe("2023-08-25");
  });

  it("turns network errors into a one-minute backoff", async () => {
    const src = createReleaseSource(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(src.counts(A)).rejects.toMatchObject({ retryAfterMs: 60_000 });
  });
});

describe("FreshBudget", () => {
  it("refills per minute and caps at perMinute", () => {
    let t = 0;
    const b = new FreshBudget(6, () => t);
    expect(Array.from({ length: 8 }, () => b.tryTake()).filter(Boolean)).toHaveLength(6);
    t = 10_000; // 10 s refills one token at 6/min
    expect(b.tryTake()).toBe(true);
    expect(b.tryTake()).toBe(false);
    t = 10 * 60_000;
    expect(b.available()).toBe(6);
  });
});
