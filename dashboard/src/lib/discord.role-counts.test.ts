import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./guild-access", () => ({ fetchGuildMember: vi.fn() }));

import { fetchBotPostableTextChannels, fetchRoleMemberCounts } from "./discord";
import { fetchGuildMember } from "./guild-access";

const fetchMock = vi.fn();
let guildCounter = 0;
/** Each test gets its own guild id: the module cache outlives a single test. */
const freshGuild = () => `7000${++guildCounter}`;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(fetchGuildMember).mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DISCORD_BOT_TOKEN", "test-token");
  vi.stubEnv("DISCORD_BOT_CLIENT_ID", "999");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("fetchRoleMemberCounts", () => {
  it("returns the role id to count map and calls the member-counts endpoint with the bot token", async () => {
    const guild = freshGuild();
    fetchMock.mockResolvedValueOnce(json({ "1": 3 }));
    await expect(fetchRoleMemberCounts(guild)).resolves.toEqual({ "1": 3 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://discord.com/api/v10/guilds/${guild}/roles/member-counts`);
    expect(init.headers.Authorization).toBe("Bot test-token");
  });

  it("returns null on a non-2xx answer", async () => {
    fetchMock.mockResolvedValueOnce(json({ message: "Not Found" }, 404));
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toBeNull();
  });

  it("returns null when fetch throws", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toBeNull();
  });

  it("returns null for a body that is not an object", async () => {
    fetchMock.mockResolvedValueOnce(json([1, 2, 3]));
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(json("nope"));
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(json(null));
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200 }));
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toBeNull();
  });

  it("returns null without calling Discord when no bot token is configured", async () => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops entries whose count is not a number", async () => {
    fetchMock.mockResolvedValueOnce(json({ "1": 3, "2": "many", "3": null, "4": 0 }));
    await expect(fetchRoleMemberCounts(freshGuild())).resolves.toEqual({ "1": 3, "4": 0 });
  });

  it("caches a good answer for 60 seconds, then asks again", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
    const guild = freshGuild();
    fetchMock.mockResolvedValueOnce(json({ "1": 3 })).mockResolvedValueOnce(json({ "1": 4 }));
    await expect(fetchRoleMemberCounts(guild)).resolves.toEqual({ "1": 3 });
    vi.setSystemTime(Date.now() + 59_000);
    await expect(fetchRoleMemberCounts(guild)).resolves.toEqual({ "1": 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 2_000);
    await expect(fetchRoleMemberCounts(guild)).resolves.toEqual({ "1": 4 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not cache failures", async () => {
    const guild = freshGuild();
    fetchMock.mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(json({ "1": 2 }));
    await expect(fetchRoleMemberCounts(guild)).resolves.toBeNull();
    await expect(fetchRoleMemberCounts(guild)).resolves.toEqual({ "1": 2 });
  });
});

describe("fetchBotPostableTextChannels", () => {
  const VIEW = 1024;
  const SEND = 2048;
  const botMember = { roles: ["200"], user: { id: "999", username: "Bypass" } };
  const roles = (guild: string) => [
    { id: guild, name: "@everyone", color: 0, position: 0, permissions: String(VIEW | SEND), managed: false },
    { id: "200", name: "Bypass", color: 0, position: 1, permissions: "0", managed: true }
  ];
  const channels = (guild: string) => [
    { id: "c1", name: "Info", type: 4, position: 0, parent_id: null },
    { id: "c2", name: "Late", type: 4, position: 1, parent_id: null },
    // visible and writable, inside the second category
    { id: "t-late", name: "late", type: 0, position: 0, parent_id: "c2", permission_overwrites: [] },
    // the bot cannot send here
    {
      id: "t-readonly",
      name: "rules",
      type: 0,
      position: 0,
      parent_id: "c1",
      permission_overwrites: [{ id: guild, type: 0, allow: "0", deny: String(SEND) }]
    },
    // the bot cannot even see it
    {
      id: "t-hidden",
      name: "staff",
      type: 0,
      position: 1,
      parent_id: "c1",
      permission_overwrites: [{ id: guild, type: 0, allow: "0", deny: String(VIEW) }]
    },
    // hidden from everyone, but the bot role allows it back (announcement channel)
    {
      id: "t-bot",
      name: "bot-only",
      type: 5,
      position: 2,
      parent_id: "c1",
      permission_overwrites: [
        { id: guild, type: 0, allow: "0", deny: String(VIEW) },
        { id: "200", type: 0, allow: String(VIEW), deny: "0" }
      ]
    },
    // no category
    { id: "t-top", name: "general", type: 0, position: 0, parent_id: null },
    // not text channels
    { id: "v1", name: "Lounge", type: 2, position: 0, parent_id: "c2" },
    { id: "f1", name: "forum", type: 15, position: 3, parent_id: "c1" }
  ];

  function mockDiscord(guild: string) {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith(`/guilds/${guild}/roles`)) return json(roles(guild));
      if (url.endsWith(`/guilds/${guild}/channels`)) return json(channels(guild));
      throw new Error(`unexpected fetch ${url}`);
    });
  }

  it("lists only the text channels where the bot can View and Send, in category order, with parent names", async () => {
    const guild = freshGuild();
    mockDiscord(guild);
    vi.mocked(fetchGuildMember).mockResolvedValueOnce(botMember);
    await expect(fetchBotPostableTextChannels(guild)).resolves.toEqual([
      { id: "t-top", name: "general", parentName: null },
      { id: "t-bot", name: "bot-only", parentName: "Info" },
      { id: "t-late", name: "late", parentName: "Late" }
    ]);
    expect(fetchGuildMember).toHaveBeenCalledWith(guild, "999");
  });

  it("uses the configured bot user id for member overwrites when the member payload has no user", async () => {
    const guild = freshGuild();
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/roles")) return json(roles(guild));
      return json([
        {
          id: "t-member",
          name: "just-for-bot",
          type: 0,
          position: 0,
          parent_id: null,
          permission_overwrites: [
            { id: guild, type: 0, allow: "0", deny: String(VIEW | SEND) },
            { id: "999", type: 1, allow: String(VIEW | SEND), deny: "0" }
          ]
        }
      ]);
    });
    vi.mocked(fetchGuildMember).mockResolvedValueOnce({ roles: [] });
    await expect(fetchBotPostableTextChannels(guild)).resolves.toEqual([{ id: "t-member", name: "just-for-bot", parentName: null }]);
  });

  it("returns an empty list when the bot is not in the server or its member cannot be read", async () => {
    const guild = freshGuild();
    mockDiscord(guild);
    vi.mocked(fetchGuildMember).mockResolvedValueOnce(null);
    await expect(fetchBotPostableTextChannels(guild)).resolves.toEqual([]);
    vi.mocked(fetchGuildMember).mockResolvedValueOnce(undefined);
    await expect(fetchBotPostableTextChannels(guild)).resolves.toEqual([]);
  });

  it("returns an empty list when the bot user id is not configured", async () => {
    vi.stubEnv("DISCORD_BOT_CLIENT_ID", "");
    await expect(fetchBotPostableTextChannels(freshGuild())).resolves.toEqual([]);
    expect(fetchGuildMember).not.toHaveBeenCalled();
  });

  it("returns an empty list instead of throwing when the roles or channels lookup fails", async () => {
    fetchMock.mockResolvedValue(json({ message: "boom" }, 500));
    vi.mocked(fetchGuildMember).mockResolvedValueOnce(botMember);
    await expect(fetchBotPostableTextChannels(freshGuild())).resolves.toEqual([]);
  });
});
