import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

const store = vi.hoisted(() => ({
  getLastfmLink: vi.fn(),
  setScrobbling: vi.fn(),
  unlinkLastfm: vi.fn()
}));
vi.mock("../../services/lastfm/store", () => store);
const lbStore = vi.hoisted(() => ({ getLink: vi.fn(), link: vi.fn(), unlink: vi.fn() }));
vi.mock("../../services/lastfm/listenbrainzStore", () => ({ listenbrainzAccounts: lbStore }));
const lbApi = vi.hoisted(() => ({ validateToken: vi.fn() }));
vi.mock("../../services/lastfm/listenbrainz", async (original) => ({ ...(await original<object>()), ...lbApi }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => true }) } }));

import lastfm from "../../commands/lastfm";

const ENV = ["LASTFM_API_KEY", "LASTFM_API_SECRET", "LINKED_ACCOUNTS_KEY"] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

const TOKEN = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

function interaction(sub: string, options: Record<string, unknown> = {}, group: string | null = null) {
  const replies: any[] = [];
  return {
    replies,
    user: { id: "111111111111111111" },
    inCachedGuild: () => true,
    options: {
      getSubcommand: () => sub,
      getSubcommandGroup: () => group,
      getBoolean: (name: string) => (options[name] as boolean | undefined) ?? null,
      getString: (name: string) => (options[name] as string | undefined) ?? null
    },
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async (body: unknown) => {
      replies.push(body);
    }),
    reply: vi.fn(async (body: unknown) => {
      replies.push(body);
    })
  };
}

function setEnv(lastfm: boolean) {
  process.env.LINKED_ACCOUNTS_KEY = "a-long-enough-secret";
  if (lastfm) {
    process.env.LASTFM_API_KEY = "key";
    process.env.LASTFM_API_SECRET = "secret";
  } else {
    delete process.env.LASTFM_API_KEY;
    delete process.env.LASTFM_API_SECRET;
  }
}

function buttons(reply: any): Array<{ url: string; label: string }> {
  return (reply.components ?? []).flatMap((row: any) => row.toJSON().components);
}

beforeEach(() => {
  for (const fn of [...Object.values(store), ...Object.values(lbStore), ...Object.values(lbApi)]) fn.mockReset();
  setEnv(true);
});
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("/lastfm", () => {
  it("registers link, unlink, status, scrobbling and the listenbrainz group with English descriptions", () => {
    const json = lastfm.data.toJSON() as any;
    expect(json.name).toBe("lastfm");
    expect(json.description).toBe(en.lastfm.description);
    expect(json.options.map((o: any) => o.name)).toEqual(["link", "unlink", "status", "scrobbling", "listenbrainz"]);
    for (const option of json.options) expect(option.description.length).toBeLessThanOrEqual(100);
    const group = json.options.find((o: any) => o.name === "listenbrainz");
    expect(group.options.map((o: any) => o.name)).toEqual(["link", "unlink", "status"]);
    expect(group.options[0].options[0]).toMatchObject({ name: "token", required: true, min_length: 36, max_length: 36 });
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

  it("shows up with only the encryption key (for ListenBrainz); the Last.fm part says it isn't set up", async () => {
    setEnv(false);
    expect(lastfm.isAvailable()).toBe(true);
    const i = interaction("status");
    await lastfm.execute(i as any);
    expect(i.replies[0].content).toContain("Last.fm scrobbling isn't set up");
    expect(store.getLastfmLink).not.toHaveBeenCalled();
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

  describe("listenbrainz", () => {
    it("link: refuses something that isn't a token without asking ListenBrainz", async () => {
      const i = interaction("link", { token: "not-a-token-at-all-not-a-token-at-a" }, "listenbrainz");
      await lastfm.execute(i as any);
      expect(i.deferReply).toHaveBeenCalled();
      expect(lbApi.validateToken).not.toHaveBeenCalled();
      expect(i.replies[0].content).toContain(en.lastfm.listenbrainz.badToken);
      expect(buttons(i.replies[0])[0].url).toBe("https://listenbrainz.org/settings/");
    });

    it("link: a token ListenBrainz refuses is not stored", async () => {
      lbApi.validateToken.mockResolvedValue(null);
      const i = interaction("link", { token: TOKEN }, "listenbrainz");
      await lastfm.execute(i as any);
      expect(i.replies[0].content).toContain(en.lastfm.listenbrainz.invalidToken);
      expect(lbStore.link).not.toHaveBeenCalled();
    });

    it("link: stores a valid token under the ListenBrainz name, without echoing it", async () => {
      lbApi.validateToken.mockResolvedValue("rj");
      const i = interaction("link", { token: ` ${TOKEN} ` }, "listenbrainz");
      await lastfm.execute(i as any);
      expect(lbApi.validateToken).toHaveBeenCalledWith(TOKEN);
      expect(lbStore.link).toHaveBeenCalledWith("111111111111111111", "rj", TOKEN);
      expect(i.replies[0].content).toContain("Linked to **[rj](https://listenbrainz.org/user/rj/)**");
      expect(JSON.stringify(i.replies)).not.toContain(TOKEN);
      expect(i.reply).not.toHaveBeenCalled();
    });

    it("link: works without the Last.fm API account", async () => {
      setEnv(false);
      lbApi.validateToken.mockResolvedValue("rj");
      const i = interaction("link", { token: TOKEN }, "listenbrainz");
      await lastfm.execute(i as any);
      expect(lbStore.link).toHaveBeenCalled();
    });

    it("link: a ListenBrainz outage answers instead of throwing, and logs no token", async () => {
      lbApi.validateToken.mockRejectedValue(new Error("ListenBrainz validate-token: timed out"));
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const i = interaction("link", { token: TOKEN }, "listenbrainz");
      await lastfm.execute(i as any);
      expect(i.replies[0].content).toContain(en.lastfm.listenbrainz.error);
      expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
      log.mockRestore();
    });

    it("status: linked, broken, or not linked", async () => {
      lbStore.getLink.mockResolvedValue({ name: "rj", scrobbling: true, broken: false });
      const on = interaction("status", {}, "listenbrainz");
      await lastfm.execute(on as any);
      expect(on.replies[0].content).toContain("Linked to **[rj](https://listenbrainz.org/user/rj/)** · sending your listens");
      expect(on.replies[0].content).toContain(en.lastfm.listenbrainz.rules);

      lbStore.getLink.mockResolvedValue({ name: "rj", scrobbling: true, broken: true });
      const broken = interaction("status", {}, "listenbrainz");
      await lastfm.execute(broken as any);
      expect(broken.replies[0].content).toContain("ListenBrainz stopped accepting the token for **rj**");

      lbStore.getLink.mockResolvedValue(null);
      const none = interaction("status", {}, "listenbrainz");
      await lastfm.execute(none as any);
      expect(none.replies[0].content).toContain("ListenBrainz account isn't linked");
    });

    it("unlink: forgets the token", async () => {
      lbStore.getLink.mockResolvedValue({ name: "rj", scrobbling: true, broken: false });
      lbStore.unlink.mockResolvedValue(true);
      const i = interaction("unlink", {}, "listenbrainz");
      await lastfm.execute(i as any);
      expect(lbStore.unlink).toHaveBeenCalledWith("111111111111111111");
      expect(i.replies[0].content).toContain("Unlinked **rj**");
    });
  });

  it("answers a database failure instead of throwing", async () => {
    store.getLastfmLink.mockRejectedValue(new Error("down"));
    const i = interaction("status");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await lastfm.execute(i as any);
    expect(i.replies[0].content).toContain(en.lastfm.error);
  });
});
