import { QueueRepeatMode } from "discord-player";
import { Collection } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Prod 2026-12-20..25: 4 members asked /ai playlist again within 2 minutes of
// the first list. The second waited behind the first one's 19 songs (over an
// hour), so nobody heard it, and 3 of the 9 servers that tried the AI
// playlists sent the bot away minutes later.

const settings = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => settings.current }) }
}));
vi.mock("../../utils/playFlow", async (original) => ({ ...(await original<object>()), awaitVoiceJoin: vi.fn(async () => true) }));
vi.mock("../../services/ai/aiAccess", async (original) => ({
  ...(await original<object>()),
  aiAccess: vi.fn(async () => ({ premium: true, unlimited: true, daily: 5, radioBatches: 3 })),
  consumeQuota: vi.fn(async () => true)
}));
const songs = vi.hoisted(() => ({ list: 0 }));
vi.mock("../../services/ai/playlistGenerator", async (original) => ({
  ...(await original<object>()),
  generatePlaylist: vi.fn(async () => {
    songs.list++;
    return { title: `List ${songs.list}`, description: "", tracks: [1, 2, 3].map((n) => ({ title: `L${songs.list} song ${n}`, artist: "Artist" })) };
  })
}));
vi.mock("../../services/collectionPlayback", () => ({ loadCollection: vi.fn() }));

import ai from "../../commands/ai";
import en from "../../locales/en.json";
import { loadCollection } from "../../services/collectionPlayback";
import { DiscordPlayerService } from "../../services/discordPlayer";
import { TelemetryService } from "../../services/telemetry";
import { getComponentHandler } from "../../structs/componentRouter";

const track = (title: string, userId: string) => {
  const t: any = { title, metadata: null, requestedBy: { id: userId }, setMetadata: (m: unknown) => (t.metadata = m) };
  return t;
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** A server's queue: what plays, what waits, and the loader putting lists into it as the real one does. */
function server() {
  const store: any[] = [];
  const queue: any = {
    deleted: false,
    currentTrack: null,
    metadata: {},
    repeatMode: QueueRepeatMode.OFF,
    setRepeatMode: vi.fn((mode: number) => (queue.repeatMode = mode)),
    node: {
      isPlaying: () => queue.currentTrack !== null,
      paused: false,
      isPaused: () => queue.node.paused,
      resume: vi.fn(() => (queue.node.paused = false)),
      // As discord-player: a song on repeat starts over, a paused one stays.
      skip: vi.fn(() => {
        if (queue.repeatMode === QueueRepeatMode.TRACK || queue.node.paused) return;
        queue.currentTrack = queue.tracks.store.shift() ?? null;
      })
    },
    tracks: {
      store,
      toArray: () => [...queue.tracks.store],
      get size() {
        return queue.tracks.store.length;
      }
    }
  };
  vi.spyOn(DiscordPlayerService.getInstance(), "getQueue").mockImplementation(() => queue);
  const lookup = { during: () => {} };
  vi.mocked(loadCollection).mockImplementation(async (i: any, collection: any, mode: string) => {
    await tick();
    lookup.during();
    const tracks = collection.tracks.map((t: any) => track(t.title, i.user.id));
    const behind = queue.currentTrack !== null;
    const waiting = behind ? tracks : tracks.slice(1);
    if (!behind) queue.currentTrack = tracks[0];
    if (mode === "next") queue.tracks.store.unshift(...waiting);
    else queue.tracks.store.push(...waiting);
    // The songs are in; its reply is still on its way to Discord.
    await tick();
    return { tracks, behind };
  });
  return { queue, lookup, waiting: () => queue.tracks.store.map((t: any) => t.title) };
}

const ask = (userId = "u1") => askFor(userId);
function askFor(userId = "u1", next: boolean | null = null) {
  const i: any = {
    guildId: "g1",
    user: { id: userId },
    deferred: true,
    replied: false,
    inCachedGuild: () => true,
    options: { getSubcommand: () => "playlist", getString: () => "chill", getInteger: () => null, getBoolean: (n: string) => (n === "next" ? next : null) },
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined)
  };
  return {
    i,
    run: async () => {
      await ai.execute(i);
      return buttons(i.followUp.mock.calls[0][0]);
    }
  };
}

const buttons = (message: any): { custom_id: string; label: string }[] =>
  message.components[0].toJSON().components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components);

function press(customId: string, { userId = "u1", channelId = "v1" } = {}) {
  const guild: any = { id: "g1", name: "Server", ownerId: "owner" };
  const member = { id: userId, user: { id: userId }, guild, voice: { channelId, channel: null }, permissions: { has: () => false }, roles: { cache: new Collection() } };
  guild.members = { me: { voice: { channelId: "v1", channel: null } }, cache: new Map([[userId, member]]) };
  const i: any = {
    guildId: "g1",
    guild,
    channelId: "c1",
    channel: { isThread: () => false },
    user: { id: userId },
    member,
    inCachedGuild: () => true,
    isButton: () => true,
    reply: vi.fn(async () => undefined),
    deferUpdate: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined)
  };
  const found = getComponentHandler(customId)!;
  return { i, run: () => found.handler(i, found.args) };
}

/** The rule "only DJs add songs" (shared/permissions.ts); skipping is open to all. */
const ONLY_DJS_ADD = { groups: { play: { mode: "dj" }, skip: { mode: "everyone" } } };
const playNowOf = (list: { custom_id: string }[]) => list.find((b) => b.custom_id.startsWith("ai:now:"))?.custom_id;
const record = vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined as never);

beforeEach(() => {
  songs.list = 0;
  settings.current = {};
  record.mockClear();
});

describe("a second /ai playlist", () => {
  it("goes ahead of the member's own first list", async () => {
    const { waiting } = server();
    await ask().run();
    await ask().run();
    expect(waiting()).toEqual(["L2 song 1", "L2 song 2", "L2 song 3", "L1 song 2", "L1 song 3"]);
    await ask().run();
    expect(waiting().slice(0, 4)).toEqual(["L3 song 1", "L3 song 2", "L3 song 3", "L2 song 1"]);
  });

  it("waits its turn behind anyone else's songs", async () => {
    const { queue, waiting } = server();
    await ask().run();
    queue.tracks.store.push(track("a friend's song", "u2"));
    await ask().run();
    expect(waiting()).toEqual(["L1 song 2", "L1 song 3", "a friend's song", "L2 song 1", "L2 song 2", "L2 song 3"]);
  });

  it("waits behind another member's list, and behind the member's own picked songs", async () => {
    const first = server();
    await ask("u2").run();
    await ask("u1").run();
    expect(first.waiting().slice(0, 2)).toEqual(["L1 song 2", "L1 song 3"]);

    const { queue, waiting } = server();
    queue.currentTrack = track("on", "u1");
    queue.tracks.store.push(track("picked with /play", "u1"));
    await ask("u1").run();
    expect(waiting()[0]).toBe("picked with /play");
  });

  it("keeps the place of a song someone added while the list was looked up", async () => {
    const { queue, lookup, waiting } = server();
    await ask().run();
    lookup.during = () => queue.tracks.store.push(track("a friend's song", "u2"));
    await ask().run();
    expect(waiting().indexOf("a friend's song")).toBeLessThan(waiting().indexOf("L2 song 1"));
  });

  it("says on its card where it waits", async () => {
    server();
    await ask().run();
    const { i, run } = askFor();
    await run();
    expect(JSON.stringify(i.followUp.mock.calls[0][0].components[0].toJSON())).toContain(en.collections.load.queuedNext);
  });
});

describe("Play now", () => {
  it("is offered only when the list waits behind a song", async () => {
    server();
    expect(playNowOf(await ask().run())).toBeUndefined();
    const second = await ask().run();
    expect(second[0]).toMatchObject({ label: en.ai.card.playNow });
    expect(playNowOf(second)).toBeDefined();
  });

  it("plays the list at once, ahead of everyone's songs, and is recorded", async () => {
    const { queue, waiting } = server();
    await ask().run();
    queue.tracks.store.push(track("a friend's song", "u2"));
    const id = playNowOf(await ask().run())!;

    const { i, run } = press(id);
    await run();

    expect(queue.currentTrack.title).toBe("L2 song 1");
    expect(waiting()).toEqual(["L2 song 2", "L2 song 3", "L1 song 2", "L1 song 3", "a friend's song"]);
    expect(playNowOf(buttons(i.update.mock.calls[0][0]))).toBeUndefined();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ command: "ai", subcommand: "card:now", ok: true }));
  });

  it("skips nothing on a second press", async () => {
    const { queue } = server();
    await ask().run();
    const id = playNowOf(await ask().run())!;
    await press(id).run();
    await press(id).run();
    expect(queue.node.skip).toHaveBeenCalledOnce();
    expect(queue.currentTrack.title).toBe("L2 song 1");
  });

  it.each([
    ["with nothing playing any more", null],
    ["with someone else's song on", "a friend's song"]
  ])("adds the list once for two quick presses, %s", async (_name, on) => {
    const { queue, waiting } = server();
    await ask().run();
    const id = playNowOf(await ask().run())!;
    queue.currentTrack = on && track(on, "u2");
    queue.tracks.store = [];

    const second = press(id);
    const first = press(id).run();
    // Its songs are in, the first press is still answering.
    await new Promise((resolve) => setTimeout(resolve, 7));
    await Promise.all([first, second.run()]);

    expect(second.i.deferUpdate).toHaveBeenCalledOnce();
    expect(queue.currentTrack.title).toBe("L2 song 1");
    expect(waiting()).toEqual(["L2 song 2", "L2 song 3"]);
  });

  it("starts the list when the song playing was paused", async () => {
    const { queue } = server();
    await ask().run();
    const id = playNowOf(await ask().run())!;
    queue.node.paused = true;
    await press(id).run();
    expect(queue.currentTrack.title).toBe("L2 song 1");
  });

  it("takes the song playing off repeat, or it would start over", async () => {
    const { queue } = server();
    await ask().run();
    const id = playNowOf(await ask().run())!;
    queue.repeatMode = QueueRepeatMode.TRACK;
    await press(id).run();
    expect(queue.currentTrack.title).toBe("L2 song 1");
  });

  it("queues the list again when its songs were cleared", async () => {
    const { queue } = server();
    await ask().run();
    const id = playNowOf(await ask().run())!;
    queue.tracks.store = [];
    await press(id).run();
    expect(queue.currentTrack.title).toBe("L2 song 1");
    expect(queue.node.skip).toHaveBeenCalledOnce();
  });

  it("plays it without skipping when nothing is on any more", async () => {
    const { queue } = server();
    await ask().run();
    const id = playNowOf(await ask().run())!;
    queue.currentTrack = null;
    queue.tracks.store = [];
    await press(id).run();
    expect(queue.currentTrack.title).toBe("L2 song 1");
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it.each([
    ["outside the bot's voice channel", { channelId: "other" }, {}, "skipRule"],
    ["the server lets skip but not add songs", {}, { permissionConfig: ONLY_DJS_ADD }, "playRule"],
    ["blacklisted on the server", {}, { blacklistedUsers: ["u1"] }, "serverRule"]
  ])("cuts nothing off for a member %s", async (_name, who, rules, refused) => {
    const { queue, waiting } = server();
    await ask().run();
    const id = playNowOf(await ask().run())!;
    const before = waiting();
    settings.current = rules;

    const { i, run } = press(id, who);
    await run();

    expect(queue.node.skip).not.toHaveBeenCalled();
    expect(waiting()).toEqual(before);
    expect(i.reply).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ command: "ai", subcommand: "card:now", refused }));
  });
});
