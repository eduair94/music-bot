import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/** Next's cache as this module relies on it: a value is kept, a throw is not. Always stale here, so every call reads. */
vi.mock("next/cache", () => ({
  unstable_cache: (read: () => Promise<unknown>) => {
    let last: { value: unknown } | null = null;
    return async () => {
      try {
        last = { value: await read() };
      } catch (error) {
        if (!last) throw error;
      }
      return last!.value;
    };
  },
}));

const fetchMock = vi.fn();
const reply = (status: number, body: unknown = {}) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const empty = { data: { pageProps: { businessUnit: { numberOfReviews: 0, trustScore: 0 }, reviews: [] } } };

describe("getTrustpilotPage", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00Z"), toFake: ["Date"] });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });
  const load = async () => (await import("./trustpilot")).getTrustpilotPage;

  it("asks for this domain and tells an empty page from no page", async () => {
    const get = await load();
    reply(404);
    expect(await get()).toBeNull();
    reply(200, empty);
    expect(await get()).toEqual({ total: 0, score: null, reviews: [] });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\?domain=bypassmusicbot\.com$/);
  });

  it("keeps the last answer when a read fails, and forgets it when the page is gone", async () => {
    const get = await load();
    reply(200, empty);
    expect(await get()).not.toBeNull();
    reply(503);
    expect(await get()).not.toBeNull();
    reply(200, { error: "not a page" });
    expect(await get()).not.toBeNull();
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    expect(await get()).not.toBeNull();
    reply(404);
    expect(await get()).toBeNull();
  });

  it("with nothing read yet, a failure hides the section and waits ten minutes before asking again", async () => {
    const get = await load();
    reply(401);
    expect(await get()).toBeNull();
    expect(await get()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-28T12:10:01Z"));
    reply(200, empty);
    expect(await get()).not.toBeNull();
  });

  it("does not hold the page for a slow read, whose answer serves the next render", async () => {
    const get = await load();
    let answer = (_: Response) => {};
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    const started = performance.now();
    expect(await get()).toBeNull();
    expect(performance.now() - started).toBeLessThan(2500);
    answer(new Response(JSON.stringify(empty)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    fetchMock.mockRejectedValueOnce(new Error("down"));
    expect(await get()).not.toBeNull();
  });

  it("shows the last answer while a new read hangs", async () => {
    const get = await load();
    reply(200, empty);
    expect(await get()).not.toBeNull();
    fetchMock.mockReturnValueOnce(new Promise<Response>(() => {}));
    expect(await get()).not.toBeNull();
  });
});
