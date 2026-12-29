import { EventEmitter } from "events";
import { QueueRepeatMode } from "discord-player";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";

const settings = vi.fn(async () => ({}) as Record<string, unknown>);
const change = vi.hoisted(() => ({ settings: (_guildId: string) => undefined as void }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: settings, getCachedSettings: () => null, onChange: (listener: (guildId: string) => void) => void (change.settings = listener) }) }
}));
vi.mock("../../services/sessionEnd", async (original) => ({
  ...(await original<object>()),
  takeSession: () => null,
  prepareSessionOffer: async () => null
}));
vi.mock("../../services/expiringPosts", () => ({ scheduleDelete: vi.fn(async () => undefined) }));

import { DiscordPlayerService } from "../../services/discordPlayer";
import { PlayerPanelService } from "../../services/playerPanel";
import { commands } from "../../structs/commandRegistry";
import { registerListenerNews } from "../../structs/listenerNews";

const getPlayer = vi.spyOn(DiscordPlayerService.getInstance(), "getPlayer").mockReturnValue(null as any);
vi.spyOn(DiscordPlayerService.getInstance(), "openTrackPlayedMs").mockReturnValue(0 as any);
const panel = PlayerPanelService.getInstance();
const queue: any = {
  guild: { id: "g1", name: "Server", preferredLocale: "en-US" },
  metadata: {},
  deleted: false,
  currentTrack: { title: "Song", author: "Artist", url: "https://example.com/a", thumbnail: "", durationMS: 60_000, requestedBy: null, playlist: null, metadata: null },
  repeatMode: QueueRepeatMode.OFF,
  tracks: { size: 0, at: () => undefined },
  node: { isPaused: () => false, getTimestamp: () => null, volume: 80 },
  player: { client: {} },
  channel: null,
  connection: null
};

const latest = vi.fn(() => null as string | null);
const takeRecap = vi.fn(() => null as (() => string) | null);

/** The last part of the card, where the Pass line goes. */
async function foot(): Promise<any> {
  return ((await panel.render(queue)).toJSON().components as any[]).at(-1);
}

/** The card as the end of the session leaves it. */
async function ended(reason: "ended" | "stopped" | "disconnected" | "restarting"): Promise<string> {
  const edit = vi.fn(async (_payload: any) => ({}));
  vi.spyOn(panel as any, "fetchPanel").mockResolvedValue({ edit });
  await panel.end(queue, reason);
  return JSON.stringify(edit.mock.calls[0][0].components.map((c: any) => c.toJSON()));
}

beforeEach(() => {
  settings.mockResolvedValue({});
  latest.mockReturnValue(null);
  takeRecap.mockReset().mockReturnValue(null);
  registerListenerNews({ latest, takeRecap });
  commands.set("pass", {} as any);
});
afterEach(() => {
  commands.delete("pass");
  registerListenerNews(null);
});

describe("the Pass on the playing card", () => {
  it("has a button to today's tasks, saying what listening is for", async () => {
    const section = await foot();
    expect(section.accessory).toMatchObject({ custom_id: "rewards:open:panel", label: en.player.todaysTasks });
    expect(section.components[0].content).toBe(`-# 🎟️ ${en.player.tasksLine}`);
  });

  it("says who just earned something instead", async () => {
    latest.mockReturnValue("🏅 **Doors Open** · <@1>");
    expect((await foot()).components[0].content).toBe("-# 🏅 **Doors Open** · <@1>");
  });

  it("names nobody where level-ups are off, and keeps the button", async () => {
    latest.mockReturnValue("🏅 **Doors Open** · <@1>");
    settings.mockResolvedValue({ levelUps: false });
    const section = await foot();
    expect(section.accessory.custom_id).toBe("rewards:open:panel");
    expect(section.components[0].content).not.toContain("<@1>");
  });

  it.each([
    ["answers with its defaults", async () => ({ unread: true })],
    ["fails", async () => Promise.reject(new Error("down"))]
  ])("shows nothing of it when the settings are unknown: the service %s", async (_how, answer) => {
    latest.mockReturnValue("🏅 **Doors Open** · <@1>");
    takeRecap.mockReturnValue(() => "RECAP <@1>");
    settings.mockImplementation(answer);
    expect(JSON.stringify(await foot())).not.toMatch(/<@1>|rewards:open/);
    expect(await ended("ended")).not.toContain("RECAP");
  });

  it.each([{ disabledModules: ["rewards"] }, { disabledCommands: ["pass"] }])("has no button where the server turned it off: %o", async (off) => {
    settings.mockResolvedValue(off);
    expect(JSON.stringify(await foot())).not.toContain("rewards:open");
  });

  it("shows only the news on a bot without the Pass (a fleet bot), and nothing without news", async () => {
    commands.delete("pass");
    expect(JSON.stringify(await foot())).not.toMatch(/rewards:open|Doors Open/);
    latest.mockReturnValue("🏅 **Doors Open** · <@1>");
    expect(await foot()).toMatchObject({ type: 10, content: "-# 🏅 **Doors Open** · <@1>" });
  });
});

describe("what the session earned, on the card at the end", () => {
  beforeEach(() => takeRecap.mockReturnValue(() => "RECAP <@1>"));

  it.each(["ended", "stopped", "disconnected"] as const)("is listed when the music %s", async (reason) => {
    expect(await ended(reason)).toContain("RECAP <@1>");
  });

  it("is forgotten, not shown, when the bot restarts", async () => {
    expect(await ended("restarting")).not.toContain("RECAP");
    expect(takeRecap).toHaveBeenCalledWith("g1");
  });

  it("leaves the card of an empty channel as it was when nobody earned anything", async () => {
    takeRecap.mockReturnValue(null);
    expect(await ended("disconnected")).not.toMatch(/rewards:open|feedback:open/);
  });

  it("is left out where level-ups are off", async () => {
    settings.mockResolvedValue({ levelUps: false });
    expect(await ended("ended")).not.toContain("RECAP");
  });
});

describe("the names, once a server turns them off", () => {
  const getQueue = vi.spyOn(DiscordPlayerService.getInstance(), "getQueue");
  beforeEach(() => {
    getPlayer.mockReturnValueOnce({ events: new EventEmitter() } as any);
    panel.attach();
  });
  afterEach(() => void getQueue.mockReset());

  it("leave the playing card", () => {
    const refresh = vi.spyOn(panel, "refresh").mockImplementation(() => undefined);
    getQueue.mockReturnValue(queue);
    change.settings("g1");
    expect(refresh).toHaveBeenCalledWith(queue);
    refresh.mockRestore();
  });

  /** The card a session left, as Discord holds it: `edit` gets each later change. */
  async function leftBehind(): Promise<{ edit: ReturnType<typeof vi.fn>; parts: any[] }> {
    getQueue.mockReturnValue(null);
    takeRecap.mockReturnValue(() => "RECAP <@1>");
    const card: any = { components: [] };
    const edit = vi.fn(async (payload: any) => ((card.components = payload.components), card));
    Object.assign(card, { edit, fetch: async () => card });
    vi.spyOn(panel as any, "fetchPanel").mockResolvedValue(card);
    await panel.end(queue, "ended");
    const parts = card.components[0].toJSON().components;
    edit.mockClear();
    return { edit, parts };
  }

  it("leave the card of a session that ended, and nothing else does", async () => {
    const { edit, parts } = await leftBehind();
    settings.mockResolvedValue({ levelUps: false });
    change.settings("g1");
    await vi.waitFor(() => expect(edit).toHaveBeenCalledOnce());
    const kept = edit.mock.calls[0][0].components[0].components;
    expect(JSON.stringify(kept)).not.toContain("RECAP");
    expect(kept).toEqual(parts.filter((part: any) => part.content !== "RECAP <@1>"));
    expect(kept).toHaveLength(parts.length - 1);
  });

  it("leave every card still up, not just the last one", async () => {
    const cards = [await leftBehind(), await leftBehind()];
    settings.mockResolvedValue({ levelUps: false });
    change.settings("g1");
    await panel.idle("g1");
    for (const { edit } of cards) expect(edit).toHaveBeenCalledOnce();
  });

  it.each([
    ["it was another setting that changed", { levelUps: true }],
    ["the settings cannot be read", { unread: true }]
  ])("stay when %s", async (_why, now) => {
    const { edit } = await leftBehind();
    settings.mockResolvedValue(now);
    change.settings("g1");
    await panel.idle("g1");
    expect(edit).not.toHaveBeenCalled();
  });
});
