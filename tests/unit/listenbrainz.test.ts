import { describe, expect, it, vi } from "vitest";
import {
  ListenBrainzError,
  LISTENBRAINZ_MAX_BATCH,
  listensBody,
  looksLikeToken,
  playingNow,
  submitListens,
  trackMetadata,
  validateToken
} from "../../services/lastfm/listenbrainz";

const TOKEN = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const song = { artist: "Daft Punk", track: "One More Time", album: "Discovery", durationSec: 320 };

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
}

describe("ListenBrainz client", () => {
  it("knows a token by its shape", () => {
    expect(looksLikeToken(TOKEN)).toBe(true);
    expect(looksLikeToken(` ${TOKEN.toUpperCase()} `)).toBe(true);
    expect(looksLikeToken("abc")).toBe(false);
    expect(looksLikeToken(`${TOKEN}x`)).toBe(false);
  });

  it("validate-token: the user name for a valid token, null for a refused one", async () => {
    const ok = fakeFetch(200, { code: 200, valid: true, user_name: "rj" });
    expect(await validateToken(TOKEN, ok as never)).toBe("rj");
    const [url, init] = ok.mock.calls[0];
    expect(url).toBe("https://api.listenbrainz.org/1/validate-token");
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Token ${TOKEN}`);
    expect(url).not.toContain(TOKEN);

    expect(await validateToken(TOKEN, fakeFetch(200, { code: 200, valid: false }) as never)).toBeNull();
    expect(await validateToken(TOKEN, fakeFetch(401, { error: "Invalid token" }) as never)).toBeNull();
  });

  it("validate-token: an outage throws, so the user is told to retry rather than that the token is wrong", async () => {
    await expect(validateToken(TOKEN, fakeFetch(503, {}) as never)).rejects.toBeInstanceOf(ListenBrainzError);
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(validateToken(TOKEN, down as never)).rejects.toMatchObject({ status: 0, retryable: true });
  });

  it("track metadata: artist, title, album and length, sent as Bypass", () => {
    expect(trackMetadata(song)).toEqual({
      artist_name: "Daft Punk",
      track_name: "One More Time",
      release_name: "Discovery",
      additional_info: { submission_client: "Bypass", media_player: "Discord", duration_ms: 320_000 }
    });
    expect(trackMetadata({ artist: "A", track: "B" })).toEqual({
      artist_name: "A",
      track_name: "B",
      additional_info: { submission_client: "Bypass", media_player: "Discord" }
    });
  });

  it("listens: one is a single, several an import, at most a batch", () => {
    const one = listensBody([{ ...song, timestamp: 1_700_000_000.9 }]);
    expect(one.listen_type).toBe("single");
    expect(one.payload[0].listened_at).toBe(1_700_000_000);
    const many = Array.from({ length: LISTENBRAINZ_MAX_BATCH + 5 }, (_, i) => ({ ...song, timestamp: 1_700_000_000 + i }));
    const body = listensBody(many);
    expect(body.listen_type).toBe("import");
    expect(body.payload).toHaveLength(LISTENBRAINZ_MAX_BATCH);
  });

  it("playing now and submit post JSON with the token header", async () => {
    const f = fakeFetch(200, { status: "ok" });
    await playingNow(TOKEN, song, f as never);
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ listen_type: "playing_now", payload: [{ track_metadata: trackMetadata(song) }] });
    expect(await submitListens(TOKEN, [{ ...song, timestamp: 1 }, { ...song, timestamp: 2 }], f as never)).toEqual({ accepted: 2, ignored: 0 });
    expect(f.mock.calls[1][1]?.method).toBe("POST");
  });

  it("errors say whether to retry or that the token was reset", async () => {
    await expect(submitListens(TOKEN, [{ ...song, timestamp: 1 }], fakeFetch(401, { error: "Invalid token" }) as never)).rejects.toMatchObject({
      sessionInvalid: true,
      retryable: false
    });
    await expect(submitListens(TOKEN, [{ ...song, timestamp: 1 }], fakeFetch(429, {}) as never)).rejects.toMatchObject({ retryable: true });
    await expect(submitListens(TOKEN, [{ ...song, timestamp: 1 }], fakeFetch(400, { error: "bad" }) as never)).rejects.toMatchObject({
      retryable: false,
      sessionInvalid: false
    });
  });
});
