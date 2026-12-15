import { afterEach, describe, expect, it, vi } from "vitest";
import { LASTFM_PROVIDER, lastfmAuthUrl } from "../../shared/lastfm";
import {
  getSession,
  lastfmAvailable,
  lastfmCall,
  lastfmConfig,
  LastfmError,
  lastfmSignature,
  scrobble,
  scrobbleParams,
  updateNowPlaying
} from "../../shared/lastfmServer";

const CONFIG = { apiKey: "K", secret: "mysecret" };

/** A fetch that answers once with `body` (JSON) and `status`, and records what it was asked. */
function fakeFetch(body: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function form(init: RequestInit): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(String(init.body)));
}

describe("Last.fm signature (last.fm/api/authspec)", () => {
  it("matches the documented auth.getSession example", () => {
    // md5("api_keyxxxxxxxxmethodauth.getSessiontokenxxxxxxxmysecret")
    expect(lastfmSignature({ api_key: "xxxxxxxx", method: "auth.getSession", token: "xxxxxxx" }, "mysecret")).toBe(
      "68afb32bee072407a63b6c41f3e1e2b4"
    );
  });

  it("sorts by name, leaves out format and callback, and hashes UTF-8", () => {
    const params = { track: "Café", timestamp: "1700000000", sk: "SK", method: "track.scrobble", artist: "Björk", api_key: "K" };
    const expected = "bdde9b755e98858c38db58c320260033";
    expect(lastfmSignature(params, "mysecret")).toBe(expected);
    expect(lastfmSignature({ ...params, format: "json", callback: "x" }, "mysecret")).toBe(expected);
  });

  it("signs indexed batch parameters in plain string order", () => {
    const params = {
      api_key: "K",
      method: "track.scrobble",
      sk: "SK",
      ...scrobbleParams([
        { artist: "A", track: "X", timestamp: 1 },
        { artist: "B", track: "Y", timestamp: 2 }
      ])
    };
    expect(lastfmSignature(params, "mysecret")).toBe("f14b713a5e9a70a8a40d9ae26a8e867f");
  });
});

describe("Last.fm configuration", () => {
  const saved = process.env.LINKED_ACCOUNTS_KEY;
  afterEach(() => {
    if (saved === undefined) delete process.env.LINKED_ACCOUNTS_KEY;
    else process.env.LINKED_ACCOUNTS_KEY = saved;
  });

  it("is off unless the key, the secret and the encryption key are all set", () => {
    process.env.LINKED_ACCOUNTS_KEY = "a-long-enough-secret";
    expect(lastfmConfig({})).toBeNull();
    expect(lastfmConfig({ LASTFM_API_KEY: "k" })).toBeNull();
    expect(lastfmConfig({ LASTFM_API_KEY: " k ", LASTFM_API_SECRET: " s " })).toEqual({ apiKey: "k", secret: "s" });
    expect(lastfmAvailable({ LASTFM_API_KEY: "k", LASTFM_API_SECRET: "s" })).toBe(true);
    delete process.env.LINKED_ACCOUNTS_KEY;
    expect(lastfmAvailable({ LASTFM_API_KEY: "k", LASTFM_API_SECRET: "s" })).toBe(false);
  });

  it("builds the web auth URL with our callback and its state", () => {
    const url = new URL(lastfmAuthUrl("KEY", "https://bypassmusicbot.com/api/lastfm/callback?state=abc.def"));
    expect(url.origin + url.pathname).toBe("https://www.last.fm/api/auth/");
    expect(url.searchParams.get("api_key")).toBe("KEY");
    expect(url.searchParams.get("cb")).toBe("https://bypassmusicbot.com/api/lastfm/callback?state=abc.def");
    expect(LASTFM_PROVIDER).toBe("lastfm");
  });
});

describe("Last.fm calls", () => {
  it("exchanges a token for a session with a signed GET", async () => {
    const { impl, calls } = fakeFetch({ session: { name: "rj", key: "SESSION", subscriber: 0 } });
    await expect(getSession(CONFIG, "TOKEN", impl)).resolves.toEqual({ name: "rj", key: "SESSION" });
    const url = new URL(calls[0].url);
    expect(url.searchParams.get("method")).toBe("auth.getSession");
    expect(url.searchParams.get("token")).toBe("TOKEN");
    expect(url.searchParams.get("format")).toBe("json");
    expect(url.searchParams.get("api_sig")).toBe(
      lastfmSignature({ token: "TOKEN", method: "auth.getSession", api_key: "K" }, "mysecret")
    );
  });

  it("posts now playing with the session key and the song", async () => {
    const { impl, calls } = fakeFetch({ nowplaying: {} });
    await updateNowPlaying(CONFIG, "SK", { artist: "Daft Punk", track: "One More Time", album: "Discovery", durationSec: 320.4 }, impl);
    expect(calls[0].init.method).toBe("POST");
    expect(form(calls[0].init)).toMatchObject({
      method: "track.updateNowPlaying",
      sk: "SK",
      artist: "Daft Punk",
      track: "One More Time",
      album: "Discovery",
      duration: "320"
    });
  });

  it("scrobbles a batch and reads how many were accepted", async () => {
    const { impl, calls } = fakeFetch({ scrobbles: { "@attr": { accepted: 1, ignored: 1 } } });
    const result = await scrobble(
      CONFIG,
      "SK",
      [
        { artist: "A", track: "X", timestamp: 1700000000.9, durationSec: 200 },
        { artist: "B", track: "Y", timestamp: 1700000300, chosenByUser: false }
      ],
      impl
    );
    expect(result).toEqual({ accepted: 1, ignored: 1 });
    const sent = form(calls[0].init);
    expect(sent).toMatchObject({ "artist[0]": "A", "timestamp[0]": "1700000000", "duration[0]": "200", "chosenByUser[1]": "0" });
    expect(sent["chosenByUser[0]"]).toBeUndefined();
  });

  it("caps a batch at 50 songs", () => {
    const entries = Array.from({ length: 60 }, (_, i) => ({ artist: "A", track: `T${i}`, timestamp: i }));
    const params = scrobbleParams(entries);
    expect(params["track[49]"]).toBe("T49");
    expect(params["track[50]"]).toBeUndefined();
  });

  it("classifies errors: invalid session, retryable, final", async () => {
    const invalid = fakeFetch({ error: 9, message: "Invalid session key" }, 403);
    const error9 = await lastfmCall(CONFIG, "track.scrobble", {}, { post: true, fetchImpl: invalid.impl }).catch((e) => e);
    expect(error9).toBeInstanceOf(LastfmError);
    expect(error9.sessionInvalid).toBe(true);
    expect(error9.retryable).toBe(false);

    const offline = fakeFetch({ error: 11, message: "Service Offline" }, 503);
    expect((await lastfmCall(CONFIG, "m", {}, { fetchImpl: offline.impl }).catch((e) => e)).retryable).toBe(true);

    const html = { impl: (async () => new Response("<html>bad gateway</html>", { status: 502 })) as unknown as typeof fetch };
    const gateway = await lastfmCall(CONFIG, "m", {}, { fetchImpl: html.impl }).catch((e) => e);
    expect(gateway.status).toBe(502);
    expect(gateway.retryable).toBe(true);

    const bad = fakeFetch({ error: 6, message: "Invalid parameters" }, 400);
    const final = await lastfmCall(CONFIG, "m", {}, { fetchImpl: bad.impl }).catch((e) => e);
    expect(final.code).toBe(6);
    expect(final.retryable).toBe(false);
  });

  it("turns a network failure or a timeout into a retryable error", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const error = await lastfmCall(CONFIG, "m", {}, { fetchImpl: down }).catch((e) => e);
    expect(error).toBeInstanceOf(LastfmError);
    expect(error.status).toBe(0);
    expect(error.retryable).toBe(true);

    const hangs = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch;
    const timedOut = await lastfmCall(CONFIG, "m", {}, { fetchImpl: hangs, timeoutMs: 20 }).catch((e) => e);
    expect(timedOut.message).toMatch(/timed out/);
    expect(timedOut.retryable).toBe(true);
  });
});
