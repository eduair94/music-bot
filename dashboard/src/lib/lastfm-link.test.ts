import { describe, expect, it, vi } from "vitest";
import { LastfmError } from "../../../shared/lastfmServer";
import { createState } from "./connect-state";
import { completeLastfmLink, lastfmStartUrl } from "./lastfm-link";

const SECRET = "auth-secret";
const USER = "111111111111111111";
const CONFIG = { apiKey: "KEY", secret: "S" };

function attempt(overrides: Partial<Parameters<typeof completeLastfmLink>[0]> = {}) {
  const state = createState(USER, "lastfm", SECRET);
  const save = vi.fn(async () => undefined);
  const getSession = vi.fn(async () => ({ name: "rj", key: "SESSION" }));
  return {
    save,
    getSession,
    run: () =>
      completeLastfmLink({
        userId: USER,
        state,
        cookie: state,
        token: "TOKEN",
        secret: SECRET,
        config: CONFIG,
        getSession,
        save,
        ...overrides,
      }),
  };
}

describe("lastfmStartUrl", () => {
  it("sends the browser to Last.fm with our callback carrying the signed state", () => {
    const url = new URL(lastfmStartUrl("KEY", "https://bypassmusicbot.com", "abc.def"));
    expect(url.origin + url.pathname).toBe("https://www.last.fm/api/auth/");
    expect(url.searchParams.get("api_key")).toBe("KEY");
    expect(url.searchParams.get("cb")).toBe("https://bypassmusicbot.com/api/lastfm/callback?state=abc.def");
  });
});

describe("completeLastfmLink", () => {
  it("swaps the token for a session and saves it for the signed-in user", async () => {
    const { run, save, getSession } = attempt();
    await expect(run()).resolves.toEqual({ ok: true, name: "rj" });
    expect(getSession).toHaveBeenCalledWith("TOKEN");
    expect(save).toHaveBeenCalledWith(USER, { name: "rj", key: "SESSION" });
  });

  it("refuses a state that is missing, from another user or not the cookie's", async () => {
    const other = createState("222222222222222222", "lastfm", SECRET);
    for (const overrides of [{ state: null }, { state: other, cookie: other }, { cookie: createState(USER, "lastfm", SECRET) }]) {
      const { run, getSession, save } = attempt(overrides);
      await expect(run()).resolves.toEqual({ ok: false, error: "state" });
      expect(getSession).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    }
  });

  it("refuses a state issued for Spotify", async () => {
    const spotify = createState(USER, "spotify", SECRET);
    const { run } = attempt({ state: spotify, cookie: spotify });
    await expect(run()).resolves.toEqual({ ok: false, error: "state" });
  });

  it("says when Last.fm isn't configured, and when no token came back", async () => {
    await expect(attempt({ config: null }).run()).resolves.toEqual({ ok: false, error: "not_configured" });
    await expect(attempt({ token: null }).run()).resolves.toEqual({ ok: false, error: "denied" });
  });

  it("maps Last.fm's answers: unauthorized token = denied, expired = state, anything else = failed", async () => {
    const fails = (error: unknown) =>
      attempt({
        getSession: async () => {
          throw error;
        },
      }).run();
    await expect(fails(new LastfmError("14 not authorized", 403, 14))).resolves.toEqual({ ok: false, error: "denied" });
    await expect(fails(new LastfmError("15 expired", 403, 15))).resolves.toEqual({ ok: false, error: "state" });
    await expect(fails(new LastfmError("HTTP 503", 503))).resolves.toEqual({ ok: false, error: "failed" });
  });
});
