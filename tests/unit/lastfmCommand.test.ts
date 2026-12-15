import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

const store = vi.hoisted(() => ({
  getLastfmLink: vi.fn(),
  setScrobbling: vi.fn(),
  unlinkLastfm: vi.fn()
}));
vi.mock("../../services/lastfm/store", () => store);
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => true }) } }));

import lastfm from "../../commands/lastfm";

const ENV = ["LASTFM_API_KEY", "LASTFM_API_SECRET", "LINKED_ACCOUNTS_KEY"] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

function interaction(sub: string, options: Record<string, unknown> = {}) {
  const replies: any[] = [];
  return {
    replies,
    user: { id: "111111111111111111" },
    inCachedGuild: () => true,
    options: {
      getSubcommand: () => sub,
      getBoolean: (name: string) => (options[name] as boolean | undefined) ?? null
    },
    reply: vi.fn(async (body: unknown) => {
      replies.push(body);
    })
  };
}

function buttons(reply: any): Array<{ url: string; label: string }> {
  return (reply.components ?? []).flatMap((row: any) => row.toJSON().components);
}

beforeEach(() => {
  for (const fn of Object.values(store)) fn.mockReset();
});
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("/lastfm", () => {
  it("registers link, unlink, status and scrobbling with English descriptions", () => {
    const json = lastfm.data.toJSON() as any;
    expect(json.name).toBe("lastfm");
    expect(json.description).toBe(en.lastfm.description);
    expect(json.options.map((o: any) => o.name)).toEqual(["link", "unlink", "status", "scrobbling"]);
    for (const option of json.options) expect(option.description.length).toBeLessThanOrEqual(100);
  });

  it("is hidden until the API key, the secret and the encryption key are set", () => {
    for (const key of ENV) delete process.env[key];
    expect(lastfm.isAvailable()).toBe(false);
    process.env.LASTFM_API_KEY = "key";
    process.env.LASTFM_API_SECRET = "secret";
    expect(lastfm.isAvailable()).toBe(false);
    process.env.LINKED_ACCOUNTS_KEY = "a-long-enough-secret";
    expect(lastfm.isAvailable()).toBe(true);
  });

  it("link: a private button to the site's Last.fm route", async () => {
    store.getLastfmLink.mockResolvedValue(null);
    const i = interaction("link");
    await lastfm.execute(i as any);
    expect(i.replies[0].content).toContain(en.lastfm.linkPrompt);
    expect(buttons(i.replies[0])[0]).toMatchObject({ url: "https://bypassmusicbot.com/api/lastfm", label: en.lastfm.linkButton });
    expect(i.replies[0].flags).toBeDefined();
  });

  it("status: says who is linked, whether it scrobbles, and the rules", async () => {
    store.getLastfmLink.mockResolvedValue({ name: "rj", scrobbling: true, broken: false });
    const i = interaction("status");
    await lastfm.execute(i as any);
    expect(i.replies[0].content).toContain("Linked to **[rj](https://www.last.fm/user/rj)** · scrobbling **on**");
    expect(i.replies[0].content).toContain(en.lastfm.rules);
  });

  it("status: a broken link asks to link again", async () => {
    store.getLastfmLink.mockResolvedValue({ name: "rj", scrobbling: true, broken: true });
    const i = interaction("status");
    await lastfm.execute(i as any);
    expect(i.replies[0].content).toContain("Last.fm stopped accepting Bypass for **rj**");
    expect(buttons(i.replies[0])[0].label).toBe(en.lastfm.relinkButton);
  });

  it("scrobbling: turns it off and on, or says nothing is linked", async () => {
    store.setScrobbling.mockResolvedValue(true);
    store.getLastfmLink.mockResolvedValue({ name: "rj", scrobbling: false, broken: false });
    const off = interaction("scrobbling", { enabled: false });
    await lastfm.execute(off as any);
    expect(store.setScrobbling).toHaveBeenCalledWith("111111111111111111", false);
    expect(off.replies[0].content).toContain("Scrobbling is **paused** for **rj**");

    store.setScrobbling.mockResolvedValue(false);
    const none = interaction("scrobbling", { enabled: true });
    await lastfm.execute(none as any);
    expect(none.replies[0].content).toContain("isn't linked");
  });

  it("unlink: deletes the link and points to Last.fm's applications page", async () => {
    store.getLastfmLink.mockResolvedValue({ name: "rj", scrobbling: true, broken: false });
    store.unlinkLastfm.mockResolvedValue(true);
    const i = interaction("unlink");
    await lastfm.execute(i as any);
    expect(store.unlinkLastfm).toHaveBeenCalledWith("111111111111111111");
    expect(i.replies[0].content).toContain("Unlinked **rj**");
    expect(buttons(i.replies[0])[0].url).toBe("https://www.last.fm/settings/applications");
  });

  it("answers a database failure instead of throwing", async () => {
    store.getLastfmLink.mockRejectedValue(new Error("down"));
    const i = interaction("status");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await lastfm.execute(i as any);
    expect(i.replies[0].content).toContain(en.lastfm.error);
  });
});
