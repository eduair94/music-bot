import { afterEach, describe, expect, it, vi } from "vitest";
import type { LivePlaybackState, LiveTrack } from "../../../../../shared/fleet";
import { fakeAccess, fakeCtx, fakeDeps, TEST_GUILD_ID, TEST_USER_ID, type FakeDepsOverrides } from "./fake-deps";
import { getTool, runTool, toolDefinitions, toolResultContent } from "./registry";
import type { ServerSummary, ToolDeps, ToolResult } from "./types";

const USER = TEST_USER_ID;
const G = TEST_GUILD_ID;
const OTHER = "333333333333333333";
const C = "507f1f77bcf86cd799439011";
const access = fakeAccess();
const NOT_FOUND = { ok: false, error: "not_found", summary: "Playlist not found." };
const CHANGED = { ok: false, error: "invalid", summary: "The playlist changed; ask again." };
const MISSING_GUILD = "Which server? Use list_my_servers.";

afterEach(() => {
  vi.restoreAllMocks();
});

type CollectionOverrides = NonNullable<FakeDepsOverrides["collections"]>;

/** A saved playlist as `deps.collections.get` returns it: songs 1..n, "Song i" at https://example.com/i. */
function playlist(n = 12, name = "Gym") {
  return {
    id: C,
    name,
    tracks: Array.from({ length: n }, (_, i) => ({ title: `Song ${i + 1}`, author: `Artist ${i + 1}`, url: `https://example.com/${i + 1}` })),
  };
}

/** Deps whose `collections.get` finds the playlist above (n songs). */
function depsWith(n = 12, collections: CollectionOverrides = {}, overrides: FakeDepsOverrides = {}) {
  return fakeDeps({ collections: { get: vi.fn(async () => playlist(n)), ...collections }, ...overrides });
}

const failure = (status: 400 | 404, error: string) => ({ ok: false as const, status, error });

function liveTrack(i: number, overrides: Partial<LiveTrack> = {}): LiveTrack {
  return { title: `Result ${i}`, author: `Singer ${i}`, url: `https://youtu.be/id${i}`, duration: "3:20", durationMs: 200_000, ...overrides };
}

function playback(overrides: Partial<LivePlaybackState> = {}): LivePlaybackState {
  const now = Date.now();
  return {
    guildId: G,
    instance: 1,
    isConnected: true,
    isPlaying: true,
    isPaused: false,
    volume: 70,
    currentTrack: liveTrack(0, { title: "Now Song", author: "Now Artist", url: "https://youtu.be/now", duration: "3:35", durationMs: 215_000 }),
    currentPosition: 30_000,
    positionAt: now,
    queue: [],
    queueSize: 0,
    loopMode: "off",
    autoplay: false,
    filters: [],
    listeners: 1,
    lastUpdated: now,
    ...overrides,
  };
}

const searchOk = (results: unknown) => vi.fn(async () => ({ ok: true, status: 200, message: "Found", data: { results } }));

const server = (id: string, hasBypass: boolean): ServerSummary => ({ id, name: `Server ${id}`, hasBypass, canManage: true });

const PLAYLIST_TOOLS = [
  "list_my_playlists",
  "create_playlist",
  "search_songs",
  "add_to_playlist",
  "save_current_song",
  "rename_playlist",
  "delete_playlist",
  "remove_from_playlist",
];

describe("registration", () => {
  it("registers the eight playlist tools for signed-in members, with the right kinds", () => {
    const kinds: Record<string, string> = {
      list_my_playlists: "read",
      create_playlist: "act",
      search_songs: "act",
      add_to_playlist: "act",
      save_current_song: "act",
      rename_playlist: "confirm",
      delete_playlist: "confirm",
      remove_from_playlist: "confirm",
    };
    for (const name of PLAYLIST_TOOLS) {
      const tool = getTool(name);
      expect(tool, name).toBeDefined();
      expect(tool!.auth).toBe("session");
      expect(tool!.kind).toBe(kinds[name]);
    }
  });

  it("keeps every playlist parameter required, so the strict-tool limits are not spent", () => {
    for (const name of PLAYLIST_TOOLS) {
      const schema = getTool(name)!.inputSchema as { properties: Record<string, any>; required?: string[] };
      expect(Object.keys(schema.properties).sort(), name).toEqual([...(schema.required ?? [])].sort());
    }
    const track = (getTool("add_to_playlist")!.inputSchema as any).properties.track;
    expect(Object.keys(track.properties).sort()).toEqual([...track.required].sort());
    // Parse-only: never offered to the model.
    expect(JSON.stringify(getTool("remove_from_playlist")!.inputSchema)).not.toContain("trackUrls");
  });

  it("stays inside the strict-tool budget together with the other tools", () => {
    const defs = toolDefinitions();
    expect(defs.length).toBeLessThanOrEqual(20);
    expect(defs.map((d) => d.name)).toEqual(expect.arrayContaining(PLAYLIST_TOOLS));
  });

  it("gives every tool a sign-in prompt when nobody is signed in", async () => {
    const calls: [string, unknown][] = [
      ["list_my_playlists", {}],
      ["create_playlist", { name: "Gym" }],
      ["search_songs", { query: "x", guildId: "" }],
      ["add_to_playlist", { collectionId: C, track: { title: "x", author: "y", url: "https://a.b/c", duration: "" } }],
      ["save_current_song", { collectionId: C, guildId: "" }],
      ["rename_playlist", { collectionId: C, name: "New" }],
      ["delete_playlist", { collectionId: C }],
      ["remove_from_playlist", { collectionId: C, positions: [1] }],
    ];
    for (const [name, input] of calls) {
      const deps = depsWith();
      const ctx = fakeCtx({ user: null });
      expect(await runTool(name, input, ctx, deps), name).toMatchObject({ ok: false, error: "sign_in_required" });
      expect(ctx.events.some((e) => e.type === "signin"), name).toBe(true);
      for (const fn of Object.values(deps.collections)) expect(fn).not.toHaveBeenCalled();
    }
  });

  it("always acts on the signed-in member's own playlists", async () => {
    const someone = "999999999999999999";
    const ctx = () => fakeCtx({ user: { id: someone, name: "Someone" }, currentGuildId: G });
    const deps = depsWith(3, {}, { readPlayback: vi.fn(async () => playback()) });
    await runTool("list_my_playlists", {}, ctx(), deps);
    await runTool("create_playlist", { name: "Gym" }, ctx(), deps);
    await runTool("add_to_playlist", { collectionId: C, track: { title: "x", author: "y", url: "https://a.b/c", duration: "" } }, ctx(), deps);
    await runTool("save_current_song", { collectionId: C, guildId: "" }, ctx(), deps);
    await runTool("rename_playlist", { collectionId: C, name: "New" }, ctx(), deps);
    await runTool("delete_playlist", { collectionId: C }, ctx(), deps);
    await runTool("remove_from_playlist", { collectionId: C, positions: [1] }, ctx(), deps);
    const c = vi.mocked(deps.collections.list).mock.calls.concat(
      vi.mocked(deps.collections.create).mock.calls as never,
      vi.mocked(deps.collections.addTracks).mock.calls as never,
      vi.mocked(deps.collections.get).mock.calls as never,
    );
    expect(c.length).toBeGreaterThan(5);
    for (const call of c) expect(call[0]).toBe(someone);
    expect(vi.mocked(deps.collections.list).mock.calls.every(([id]) => id !== USER)).toBe(true);
  });
});

describe("list_my_playlists", () => {
  it("lists the member's playlists with their ids and sizes", async () => {
    const list = vi.fn(async () => [
      { id: C, name: "Gym", trackCount: 12 },
      { id: "507f1f77bcf86cd799439012", name: "Focus", trackCount: 1 },
    ]);
    const deps = fakeDeps({ collections: { list } });
    const result = await runTool("list_my_playlists", {}, fakeCtx(), deps);
    expect(list).toHaveBeenCalledWith(USER);
    expect(result).toEqual({
      ok: true,
      summary: "The visitor has 2 playlists.",
      data: [
        { id: C, name: "Gym", trackCount: 12 },
        { id: "507f1f77bcf86cd799439012", name: "Focus", trackCount: 1 },
      ],
    });
  });

  it("says so when there are none", async () => {
    expect(await runTool("list_my_playlists", {}, fakeCtx(), fakeDeps())).toEqual({ ok: true, summary: "The visitor has no playlists yet.", data: [] });
  });

  it("lists at most 25 and keeps the data well under the 4000-character cut", async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `507f1f77bcf86cd7994390${String(10 + i).padStart(2, "0")}`, name: `"${"N".repeat(98)}"`, trackCount: 1000 + i }));
    const deps = fakeDeps({ collections: { list: vi.fn(async () => many) } });
    const result = await runTool("list_my_playlists", {}, fakeCtx(), deps);
    const data = result.data as { id: string; name: string; trackCount: number }[];
    expect(data).toHaveLength(25);
    expect(data[0].id).toBe(many[0].id);
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(3500);
    expect(result.summary).toBe("The visitor has 40 playlists; the first 25 are listed.");
    expect(JSON.parse(toolResultContent(result)).truncated).toBeUndefined();
  });
});

describe("create_playlist", () => {
  it("creates a playlist and reports duplicates in plain words", async () => {
    const deps = fakeDeps();
    const created = await runTool("create_playlist", { name: "Gym" }, fakeCtx(), deps);
    expect(deps.collections.create).toHaveBeenCalledWith(USER, "Gym");
    expect(created).toEqual({ ok: true, summary: "Created the playlist “Gym”.", data: { id: "col-1", name: "Gym", trackCount: 0 } });

    const dup = fakeDeps({ collections: { create: async () => failure(400, "A collection with this name already exists") } });
    expect(await runTool("create_playlist", { name: "Gym" }, fakeCtx(), dup)).toMatchObject({
      ok: false,
      error: "invalid",
      summary: "A collection with this name already exists",
    });
  });

  it("trims the name and refuses an unusable one before touching the database", async () => {
    const deps = fakeDeps();
    await runTool("create_playlist", { name: "  Road trip  " }, fakeCtx(), deps);
    expect(deps.collections.create).toHaveBeenCalledWith(USER, "Road trip");
    for (const input of [{ name: "   " }, { name: "" }, { name: "x".repeat(101) }, { name: 5 }, {}, null]) {
      expect(await runTool("create_playlist", input, fakeCtx(), deps), JSON.stringify(input)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.collections.create).toHaveBeenCalledTimes(1);
    expect(await runTool("create_playlist", { name: "x".repeat(100) }, fakeCtx(), fakeDeps())).toMatchObject({ ok: true });
  });
});

describe("search_songs", () => {
  it("searches in the first server with Bypass when no server is given", async () => {
    const results = Array.from({ length: 8 }, (_, i) => liveTrack(i + 1));
    const runCommand = searchOk(results);
    const resolveAccess = vi.fn(async (guildId: string) => fakeAccess({ guildId }));
    const deps = fakeDeps({ runCommand, resolveAccess, listServers: vi.fn(async () => [server(OTHER, false), server(G, true)]) });
    const result = await runTool("search_songs", { query: "x", guildId: "" }, fakeCtx({ currentGuildId: null }), deps);
    expect(resolveAccess).toHaveBeenCalledWith(G);
    expect(runCommand).toHaveBeenCalledWith(expect.objectContaining({ guildId: G }), "search", { query: "x" }, 1);
    expect(result.ok).toBe(true);
    const data = result.data as { title: string; author: string; url: string; duration: string }[];
    expect(data).toHaveLength(5);
    expect(data[0]).toEqual({ title: "Result 1", author: "Singer 1", url: "https://youtu.be/id1", duration: "3:20" });
    expect(result.summary).toBe("Found 5 songs for “x”.");
  });

  it("prefers the named server, then the page's server, over listing servers", async () => {
    const deps = () => fakeDeps({ runCommand: searchOk([liveTrack(1)]), listServers: vi.fn(async () => [server(OTHER, true)]) });
    const named = deps();
    await runTool("search_songs", { query: "x", guildId: OTHER }, fakeCtx({ currentGuildId: G }), named);
    expect(named.resolveAccess).toHaveBeenCalledWith(OTHER);
    expect(named.listServers).not.toHaveBeenCalled();
    const page = deps();
    await runTool("search_songs", { query: "x", guildId: "" }, fakeCtx({ currentGuildId: G }), page);
    expect(page.resolveAccess).toHaveBeenCalledWith(G);
    expect(page.listServers).not.toHaveBeenCalled();
  });

  it("asks to add Bypass when no server has it, and never searches", async () => {
    for (const servers of [[], [server(G, false)]]) {
      const deps = fakeDeps({ listServers: vi.fn(async () => servers) });
      expect(await runTool("search_songs", { query: "x", guildId: "" }, fakeCtx(), deps)).toEqual({
        ok: false,
        error: "invalid",
        summary: "Add Bypass to a server first.",
      });
      expect(deps.runCommand).not.toHaveBeenCalled();
    }
  });

  it("turns an access failure into a plain result, with a sign-in prompt when the session ended", async () => {
    const denied = fakeDeps({ resolveAccess: vi.fn(async () => Promise.reject({ status: 403, message: "nope" })) });
    expect(await runTool("search_songs", { query: "x", guildId: OTHER }, fakeCtx(), denied)).toMatchObject({ ok: false, error: "not_in_server" });
    expect(denied.runCommand).not.toHaveBeenCalled();

    const expired = fakeDeps({ listServers: vi.fn(async () => Promise.reject({ status: 401, message: "expired" })) });
    const ctx = fakeCtx();
    expect(await runTool("search_songs", { query: "x", guildId: "" }, ctx, expired)).toMatchObject({ ok: false, error: "sign_in_required" });
    expect(ctx.events.filter((e) => e.type === "signin")).toHaveLength(1);
  });

  it("reports no results, refused and failed searches", async () => {
    const none = fakeDeps({ runCommand: searchOk([]) });
    expect(await runTool("search_songs", { query: "zzz", guildId: G }, fakeCtx(), none)).toEqual({ ok: true, summary: "No songs found for “zzz”.", data: [] });

    const refused = fakeDeps({ runCommand: vi.fn(async () => ({ ok: false, status: 403, message: "Not allowed", reason: "Adding songs is limited to DJs." })) });
    expect(await runTool("search_songs", { query: "x", guildId: G }, fakeCtx(), refused)).toEqual({
      ok: false,
      error: "not_allowed",
      summary: "Not allowed: Adding songs is limited to DJs.",
    });

    const offline = fakeDeps({ runCommand: vi.fn(async () => ({ ok: false, status: 504, message: "Bypass did not answer in time." })) });
    expect(await runTool("search_songs", { query: "x", guildId: G }, fakeCtx(), offline)).toEqual({ ok: false, error: "failed", summary: "Bypass did not answer in time." });

    const odd = fakeDeps({ runCommand: vi.fn(async () => ({ ok: true, status: 200, message: "Found", data: { nope: true } })) });
    expect(await runTool("search_songs", { query: "x", guildId: G }, fakeCtx(), odd)).toMatchObject({ ok: true, data: [] });
  });

  it("never reads a search the bot left unanswered as no results (final review A)", async () => {
    // The command path fails a search on timeout today; a queued answer must still not pass for "nothing found".
    const queued = fakeDeps({ runCommand: vi.fn(async () => ({ ok: true, status: 200, message: "Command queued", queued: true, commandId: "c1" })) });
    expect(await runTool("search_songs", { query: "x", guildId: G }, fakeCtx(), queued)).toEqual({
      ok: false,
      error: "bot_offline",
      summary: "Bypass did not answer in time; try the search again in a moment.",
    });
  });

  it("only offers songs that can be saved, and keeps the data small", async () => {
    const results = [
      liveTrack(1, { url: "javascript:alert(1)" }),
      liveTrack(2, { url: "" }),
      liveTrack(3, { url: `https://youtu.be/${"a".repeat(600)}` }),
      liveTrack(4, { title: "T".repeat(400), author: "A".repeat(400), duration: "" , durationMs: 65_000 }),
      liveTrack(5),
    ];
    const result = await runTool("search_songs", { query: "x", guildId: G }, fakeCtx(), fakeDeps({ runCommand: searchOk(results) }));
    const data = result.data as { title: string; author: string; url: string; duration: string }[];
    expect(data.map((d) => d.url)).toEqual(["https://youtu.be/id4", "https://youtu.be/id5"]);
    expect(data[0].title.length).toBeLessThanOrEqual(150);
    expect(data[0].author.length).toBeLessThanOrEqual(100);
    // No "m:ss" from the bot: derived from the length in milliseconds.
    expect(data[0].duration).toBe("1:05");

    const wide = Array.from({ length: 5 }, (_, i) => liveTrack(i + 1, { title: "T".repeat(400), author: "A".repeat(400), url: `https://youtu.be/${"u".repeat(480)}${i}` }));
    const big = await runTool("search_songs", { query: "x", guildId: G }, fakeCtx(), fakeDeps({ runCommand: searchOk(wide) }));
    expect(JSON.stringify(big.data).length).toBeLessThanOrEqual(3500);
    expect((big.data as unknown[]).length).toBe(5);
  });

  it("allows 20 seconds for the search and trims the query", async () => {
    const tool = getTool("search_songs")!;
    expect(tool.timeoutMs!({ query: "x", guildId: null })).toBe(20_000);
    const deps = fakeDeps({ runCommand: searchOk([]) });
    await runTool("search_songs", { query: "  blinding lights  ", guildId: G }, fakeCtx(), deps);
    expect(deps.runCommand).toHaveBeenCalledWith(access, "search", { query: "blinding lights" }, 1);
  });

  it("rejects an unusable query or server id", async () => {
    const deps = fakeDeps();
    for (const input of [
      { query: "", guildId: "" },
      { query: "   ", guildId: "" },
      { query: "q".repeat(501), guildId: "" },
      { query: 5, guildId: "" },
      { query: "x", guildId: "not-a-server" },
      { query: "x", guildId: 12 },
      {},
    ]) {
      expect(await runTool("search_songs", input, fakeCtx(), deps), JSON.stringify(input)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.runCommand).not.toHaveBeenCalled();
  });
});

describe("add_to_playlist", () => {
  const track = (overrides: Record<string, unknown> = {}) => ({ title: "Blinding Lights", author: "The Weeknd", url: "https://youtu.be/4NRXx6U8ABQ", duration: "3:20", ...overrides });

  it("only saves http(s) tracks and stores seconds", async () => {
    const deps = fakeDeps();
    expect(await runTool("add_to_playlist", { collectionId: C, track: { title: "x", author: "y", url: "javascript:alert(1)" } }, fakeCtx(), deps)).toMatchObject({
      ok: false,
      error: "invalid",
    });
    expect(deps.collections.addTracks).not.toHaveBeenCalled();
    const result = await runTool("add_to_playlist", { collectionId: C, track: track() }, fakeCtx(), deps);
    expect(deps.collections.addTracks).toHaveBeenCalledWith(USER, C, [expect.objectContaining({ duration: 200 })]);
    expect(deps.collections.addTracks).toHaveBeenCalledWith(USER, C, [
      { title: "Blinding Lights", author: "The Weeknd", url: "https://youtu.be/4NRXx6U8ABQ", duration: 200 },
    ]);
    expect(result).toMatchObject({ ok: true, summary: "Added “Blinding Lights” to the playlist (1 song now).", data: { tracksAdded: 1, totalTracks: 1 } });
  });

  it("reads h:mm:ss, and leaves the length out when it is unknown", async () => {
    const deps = fakeDeps();
    await runTool("add_to_playlist", { collectionId: C, track: track({ duration: "1:02:03" }) }, fakeCtx(), deps);
    expect(vi.mocked(deps.collections.addTracks).mock.calls[0][2][0].duration).toBe(3723);
    for (const duration of ["", undefined, null]) {
      await runTool("add_to_playlist", { collectionId: C, track: track({ duration }) }, fakeCtx(), deps);
    }
    for (const call of vi.mocked(deps.collections.addTracks).mock.calls.slice(1)) expect(call[2][0]).not.toHaveProperty("duration");
  });

  it("accepts http and https only, up to 500 characters", async () => {
    const deps = fakeDeps();
    const bad = ["javascript:alert(1)", "data:text/html,x", "ftp://a.b/c", "//a.b/c", "youtu.be/abc", "https://", "https://a b.c", `https://a.b/${"x".repeat(500)}`, 7, null];
    for (const url of bad) {
      expect(await runTool("add_to_playlist", { collectionId: C, track: track({ url }) }, fakeCtx(), deps), String(url)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.collections.addTracks).not.toHaveBeenCalled();
    for (const url of ["http://a.b/c", "HTTPS://A.B/C", `https://a.b/${"x".repeat(487)}`]) {
      expect(await runTool("add_to_playlist", { collectionId: C, track: track({ url }) }, fakeCtx(), deps), url).toMatchObject({ ok: true });
    }
    expect(deps.collections.addTracks).toHaveBeenCalledTimes(3);
  });

  it("holds the title to 1-200 characters, the author to 200 and the length to a clock reading", async () => {
    const deps = fakeDeps();
    for (const bad of [{ title: "" }, { title: "   " }, { title: "t".repeat(201) }, { title: 5 }, { author: "a".repeat(201) }, { author: 5 }, { duration: "3:20 min" }, { duration: "abc" }, { duration: "3:99" }, { duration: 200 }]) {
      expect(await runTool("add_to_playlist", { collectionId: C, track: track(bad) }, fakeCtx(), deps), JSON.stringify(bad)).toMatchObject({ ok: false, error: "invalid" });
    }
    for (const input of [{ collectionId: C }, { collectionId: C, track: "x" }, { collectionId: C, track: null }, { track: track() }]) {
      expect(await runTool("add_to_playlist", input, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.collections.addTracks).not.toHaveBeenCalled();
    expect(await runTool("add_to_playlist", { collectionId: C, track: track({ title: "t".repeat(200), author: "" }) }, fakeCtx(), deps)).toMatchObject({ ok: true });
    // No author given: the library stores "Unknown".
    expect(vi.mocked(deps.collections.addTracks).mock.calls[0][2][0]).not.toHaveProperty("author");
  });

  it("only takes a 24-character hexadecimal playlist id", async () => {
    const deps = fakeDeps();
    for (const collectionId of ["", "abc", "507f1f77bcf86cd79943901", "507f1f77bcf86cd7994390111", "507f1f77bcf86cd79943901g", { $ne: "x" }, 12, null]) {
      expect(await runTool("add_to_playlist", { collectionId, track: track() }, fakeCtx(), deps), JSON.stringify(collectionId)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.collections.addTracks).not.toHaveBeenCalled();
  });

  it("says when the playlist does not exist or cannot take the song", async () => {
    const missing = fakeDeps({ collections: { addTracks: async () => failure(404, "Collection not found") } });
    expect(await runTool("add_to_playlist", { collectionId: C, track: track() }, fakeCtx(), missing)).toEqual(NOT_FOUND);
    const refused = fakeDeps({ collections: { addTracks: async () => failure(400, "Each track must have a title and url") } });
    expect(await runTool("add_to_playlist", { collectionId: C, track: track() }, fakeCtx(), refused)).toMatchObject({
      ok: false,
      error: "invalid",
      summary: "Each track must have a title and url",
    });
  });
});

describe("save_current_song", () => {
  const input = { collectionId: C, guildId: "" };

  it("saves the song playing now, with its length in seconds", async () => {
    const deps = fakeDeps({ readPlayback: vi.fn(async () => playback()) });
    const result = await runTool("save_current_song", input, fakeCtx({ currentGuildId: G }), deps);
    expect(deps.resolveAccess).toHaveBeenCalledWith(G);
    expect(deps.readPlayback).toHaveBeenCalledWith(G, 1);
    expect(deps.collections.addTracks).toHaveBeenCalledWith(USER, C, [{ title: "Now Song", author: "Now Artist", url: "https://youtu.be/now", duration: 215 }]);
    expect(result).toMatchObject({ ok: true, summary: "Saved “Now Song” to the playlist (1 song now).", data: { tracksAdded: 1, totalTracks: 1 } });
  });

  it("falls back to the m:ss text, and leaves the length out for a live stream", async () => {
    const parsed = fakeDeps({ readPlayback: vi.fn(async () => playback({ currentTrack: liveTrack(0, { duration: "3:20", durationMs: undefined, url: "https://youtu.be/a" }) })) });
    await runTool("save_current_song", { collectionId: C, guildId: G }, fakeCtx(), parsed);
    expect(vi.mocked(parsed.collections.addTracks).mock.calls[0][2][0].duration).toBe(200);
    const live = fakeDeps({ readPlayback: vi.fn(async () => playback({ currentTrack: liveTrack(0, { duration: "", durationMs: undefined, url: "https://youtu.be/b" }) })) });
    await runTool("save_current_song", { collectionId: C, guildId: G }, fakeCtx(), live);
    expect(vi.mocked(live.collections.addTracks).mock.calls[0][2][0]).not.toHaveProperty("duration");
  });

  it("says so when nothing is playing, and saves nothing", async () => {
    for (const state of [null, playback({ currentTrack: undefined })]) {
      const deps = fakeDeps({ readPlayback: vi.fn(async () => state) });
      expect(await runTool("save_current_song", { collectionId: C, guildId: G }, fakeCtx(), deps)).toEqual({
        ok: false,
        error: "invalid",
        summary: "Nothing is playing right now.",
      });
      expect(deps.collections.addTracks).not.toHaveBeenCalled();
    }
  });

  it("uses the named server, then the page's, and otherwise asks which", async () => {
    const deps = () => fakeDeps({ readPlayback: vi.fn(async () => playback()) });
    const named = deps();
    await runTool("save_current_song", { collectionId: C, guildId: OTHER }, fakeCtx({ currentGuildId: G }), named);
    expect(named.readPlayback).toHaveBeenCalledWith(OTHER, 1);
    const none = deps();
    expect(await runTool("save_current_song", input, fakeCtx({ currentGuildId: null }), none)).toEqual({ ok: false, error: "invalid", summary: MISSING_GUILD });
    expect(none.readPlayback).not.toHaveBeenCalled();
    expect(none.collections.addTracks).not.toHaveBeenCalled();
  });

  it("needs membership of the server and a link that can be saved", async () => {
    const denied = fakeDeps({ resolveAccess: vi.fn(async () => Promise.reject({ status: 403, message: "nope" })), readPlayback: vi.fn(async () => playback()) });
    expect(await runTool("save_current_song", { collectionId: C, guildId: G }, fakeCtx(), denied)).toMatchObject({ ok: false, error: "not_in_server" });
    expect(denied.readPlayback).not.toHaveBeenCalled();

    for (const url of ["", "file:///music/a.mp3", `https://a.b/${"x".repeat(500)}`]) {
      const deps = fakeDeps({ readPlayback: vi.fn(async () => playback({ currentTrack: liveTrack(0, { url }) })) });
      expect(await runTool("save_current_song", { collectionId: C, guildId: G }, fakeCtx(), deps), url).toMatchObject({ ok: false, error: "invalid" });
      expect(deps.collections.addTracks).not.toHaveBeenCalled();
    }
  });

  it("clips a very long title and reports a missing playlist", async () => {
    const long = fakeDeps({ readPlayback: vi.fn(async () => playback({ currentTrack: liveTrack(0, { title: "T".repeat(300), author: "A".repeat(300), url: "https://a.b/c" }) })) });
    await runTool("save_current_song", { collectionId: C, guildId: G }, fakeCtx(), long);
    const saved = vi.mocked(long.collections.addTracks).mock.calls[0][2][0];
    expect(saved.title.length).toBe(200);
    expect(saved.author!.length).toBe(200);

    const missing = fakeDeps({ readPlayback: vi.fn(async () => playback()), collections: { addTracks: async () => failure(404, "Collection not found") } });
    expect(await runTool("save_current_song", { collectionId: C, guildId: G }, fakeCtx(), missing)).toEqual(NOT_FOUND);
  });
});

describe("rename_playlist", () => {
  const input = { collectionId: C, name: "Cardio" };

  it("shows a Confirm card with the old and the new name, and renames nothing yet", async () => {
    const deps = depsWith();
    const ctx = fakeCtx();
    expect(await runTool("rename_playlist", input, ctx, deps)).toMatchObject({ ok: true, status: "awaiting_confirmation" });
    expect(deps.collections.get).toHaveBeenCalledWith(USER, C);
    expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({ title: "Rename playlist “Gym” to “Cardio”", lines: [] });
    expect(deps.signConfirm).toHaveBeenCalledWith({ userId: USER, tool: "rename_playlist", args: input });
    expect(deps.collections.rename).not.toHaveBeenCalled();
  });

  it("renames once executed, and passes on a duplicate name", async () => {
    const deps = depsWith();
    const result = await getTool("rename_playlist")!.execute(input, fakeCtx(), deps);
    expect(deps.collections.rename).toHaveBeenCalledWith(USER, C, "Cardio");
    expect(result).toEqual({ ok: true, summary: "Renamed the playlist to “Cardio”.", data: { id: C, name: "Cardio", trackCount: 0 } });

    const dup = fakeDeps({ collections: { rename: async () => failure(400, "A collection with this name already exists") } });
    expect(await getTool("rename_playlist")!.execute(input, fakeCtx(), dup)).toMatchObject({ ok: false, error: "invalid", summary: "A collection with this name already exists" });
    const gone = fakeDeps({ collections: { rename: async () => failure(404, "Collection not found") } });
    expect(await getTool("rename_playlist")!.execute(input, fakeCtx(), gone)).toEqual(NOT_FOUND);
  });

  it("says when the playlist is missing or already has that name, with no card", async () => {
    const ctx = fakeCtx();
    const missing = fakeDeps();
    expect(await runTool("rename_playlist", input, ctx, missing)).toEqual(NOT_FOUND);
    const same = depsWith();
    expect(await runTool("rename_playlist", { collectionId: C, name: " Gym " }, ctx, same)).toMatchObject({ ok: false, error: "invalid" });
    expect(ctx.events.filter((e) => e.type === "confirm")).toHaveLength(0);
    expect(missing.signConfirm).not.toHaveBeenCalled();
    expect(same.signConfirm).not.toHaveBeenCalled();
  });

  it("rejects a bad id or name", async () => {
    const deps = depsWith();
    for (const bad of [{ collectionId: "x", name: "A" }, { collectionId: C, name: "" }, { collectionId: C, name: "x".repeat(101) }, { collectionId: C }, { name: "A" }]) {
      expect(await runTool("rename_playlist", bad, fakeCtx(), deps), JSON.stringify(bad)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.collections.get).not.toHaveBeenCalled();
  });
});

describe("delete_playlist", () => {
  it("puts deletes behind a confirm card with the playlist's name", async () => {
    const deps = depsWith(12);
    const ctx = fakeCtx();
    await runTool("delete_playlist", { collectionId: C }, ctx, deps);
    expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({ title: "Delete playlist “Gym” (12 songs)", lines: ["This cannot be undone."] });
    expect(deps.collections.remove).not.toHaveBeenCalled();
    expect(deps.signConfirm).toHaveBeenCalledWith({ userId: USER, tool: "delete_playlist", args: { collectionId: C } });
  });

  it("counts one song in the singular and an empty playlist as 0 songs", async () => {
    for (const [n, text] of [[1, "1 song"], [0, "0 songs"]] as const) {
      const ctx = fakeCtx();
      await runTool("delete_playlist", { collectionId: C }, ctx, depsWith(n));
      expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({ title: `Delete playlist “Gym” (${text})` });
    }
  });

  it("says the playlist was not found when there is nothing to name", async () => {
    const ctx = fakeCtx();
    const deps = fakeDeps();
    expect(await runTool("delete_playlist", { collectionId: C }, ctx, deps)).toEqual(NOT_FOUND);
    expect(ctx.events.filter((e) => e.type === "confirm")).toHaveLength(0);
    expect(deps.signConfirm).not.toHaveBeenCalled();
  });

  it("deletes once executed, and reports a playlist that is already gone", async () => {
    const deps = fakeDeps();
    expect(await getTool("delete_playlist")!.execute({ collectionId: C }, fakeCtx(), deps)).toEqual({ ok: true, summary: "Deleted the playlist." });
    expect(deps.collections.remove).toHaveBeenCalledWith(USER, C);
    const gone = fakeDeps({ collections: { remove: async () => failure(404, "Collection not found") } });
    expect(await getTool("delete_playlist")!.execute({ collectionId: C }, fakeCtx(), gone)).toEqual(NOT_FOUND);
  });

  it("rejects a bad id", async () => {
    const deps = depsWith();
    for (const bad of [{ collectionId: "../x" }, {}, { collectionId: 1 }]) {
      expect(await runTool("delete_playlist", bad, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.collections.get).not.toHaveBeenCalled();
  });
});

describe("remove_from_playlist", () => {
  const signed = { collectionId: C, positions: [1, 3], trackUrls: ["https://example.com/1", "https://example.com/3"] };

  /** What the Confirm endpoint does with signed args: parse, prepare again, then execute. */
  async function confirm(args: unknown, deps: ToolDeps): Promise<ToolResult> {
    const tool = getTool("remove_from_playlist")!;
    const parsed = tool.parse(args);
    if (!parsed.ok) return { ok: false, error: "invalid", summary: parsed.error };
    const ctx = fakeCtx();
    const prepared = await tool.prepare!(parsed.value, ctx, deps);
    return "card" in prepared ? tool.execute(parsed.value, ctx, deps) : prepared;
  }

  it("removes 1-based positions as 0-based indexes once executed", async () => {
    const tool = getTool("remove_from_playlist")!;
    const deps = depsWith(12, { removeTracks: vi.fn(async (_u: string, _id: string, indexes: number[]) => ({ ok: true as const, value: { removedCount: indexes.length, totalTracks: 10 } })) });
    const result = await tool.execute({ collectionId: C, positions: [1, 3], trackUrls: ["https://example.com/1", "https://example.com/3"] }, fakeCtx(), deps);
    expect(deps.collections.removeTracks).toHaveBeenCalledWith(USER, C, [0, 2]);
    expect(result).toMatchObject({ ok: true, summary: "Removed 2 songs from the playlist (10 left).", data: { removedCount: 2, totalTracks: 10 } });
  });

  it("never removes without the signed URLs, and reads nothing first", async () => {
    const tool = getTool("remove_from_playlist")!;
    const deps = depsWith(12);
    for (const args of [{ collectionId: C, positions: [1, 3] }, { collectionId: C, positions: [1] }]) {
      expect(await tool.execute(args, fakeCtx(), deps)).toEqual(CHANGED);
    }
    expect(deps.collections.removeTracks).not.toHaveBeenCalled();
    expect(deps.collections.get).not.toHaveBeenCalled();
    // Through the registry too: a confirm tool only ever reaches execute with args its own prepare signed.
    const parsed = tool.parse({ collectionId: C, positions: [1, 3] });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await tool.execute(parsed.value, fakeCtx(), deps)).toEqual(CHANGED);
    expect(deps.collections.removeTracks).not.toHaveBeenCalled();
  });

  it("shows a Confirm card naming the songs, and removes nothing yet", async () => {
    const deps = depsWith(12);
    const ctx = fakeCtx();
    expect(await runTool("remove_from_playlist", { collectionId: C, positions: [1, 3] }, ctx, deps)).toMatchObject({ ok: true, status: "awaiting_confirmation" });
    expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({
      title: "Remove 2 songs from “Gym”",
      lines: ["Song 1", "Song 3", "This cannot be undone."],
    });
    expect(deps.collections.removeTracks).not.toHaveBeenCalled();
    expect(deps.collections.get).toHaveBeenCalledWith(USER, C);
  });

  it("uses the singular for one song and lists at most 10 titles", async () => {
    const one = fakeCtx();
    await runTool("remove_from_playlist", { collectionId: C, positions: [2] }, one, depsWith(5));
    expect(one.events.find((e) => e.type === "confirm")).toMatchObject({ title: "Remove 1 song from “Gym”", lines: ["Song 2", "This cannot be undone."] });

    const many = fakeCtx();
    await runTool("remove_from_playlist", { collectionId: C, positions: Array.from({ length: 13 }, (_, i) => i + 1) }, many, depsWith(20));
    const card = many.events.find((e) => e.type === "confirm") as { title: string; lines: string[] };
    expect(card.title).toBe("Remove 13 songs from “Gym”");
    expect(card.lines).toHaveLength(12);
    expect(card.lines[0]).toBe("Song 1");
    expect(card.lines[9]).toBe("Song 10");
    expect(card.lines.slice(10)).toEqual(["…and 3 more", "This cannot be undone."]);
  });

  it("signs the URL of each song the card names, in the order given", async () => {
    const deps = depsWith(12);
    await runTool("remove_from_playlist", { collectionId: C, positions: [4, 3] }, fakeCtx(), deps);
    expect(deps.signConfirm).toHaveBeenCalledWith({
      userId: USER,
      tool: "remove_from_playlist",
      args: { collectionId: C, positions: [4, 3], trackUrls: ["https://example.com/4", "https://example.com/3"] },
    });
  });

  it("dedupes positions and holds them to whole numbers from 1", () => {
    const tool = getTool("remove_from_playlist")!;
    expect(tool.parse({ collectionId: C, positions: [3, 1, 3, 1] })).toEqual({ ok: true, value: { collectionId: C, positions: [3, 1] } });
    for (const positions of [[0], [-1], [1.5], ["1"], [null], [], "1", null, undefined, [1, 0], Array.from({ length: 101 }, (_, i) => i + 1), [100_001]]) {
      expect(tool.parse({ collectionId: C, positions }).ok, JSON.stringify(positions)).toBe(false);
    }
    expect(tool.parse({ collectionId: "nope", positions: [1] }).ok).toBe(false);
  });

  it("refuses a position past the end, or a playlist that is not there, without a card", async () => {
    const ctx = fakeCtx();
    const deps = depsWith(5);
    expect(await runTool("remove_from_playlist", { collectionId: C, positions: [4, 9] }, ctx, deps)).toEqual({
      ok: false,
      error: "invalid",
      summary: "Position 9 is past the end of the playlist (5 songs).",
    });
    expect(await runTool("remove_from_playlist", { collectionId: C, positions: [1] }, ctx, fakeDeps())).toEqual(NOT_FOUND);
    expect(ctx.events.filter((e) => e.type === "confirm")).toHaveLength(0);
    expect(deps.signConfirm).not.toHaveBeenCalled();
  });

  it("refuses songs whose link cannot travel in a signed card", async () => {
    const odd = { ...playlist(3), tracks: [{ title: "No link", author: "x", url: "" }, { title: "Long link", author: "x", url: `https://a.b/${"x".repeat(2000)}` }, ...playlist(1).tracks] };
    for (const positions of [[1], [2]]) {
      const deps = fakeDeps({ collections: { get: vi.fn(async () => odd) } });
      expect(await runTool("remove_from_playlist", { collectionId: C, positions }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
      expect(deps.signConfirm).not.toHaveBeenCalled();
    }
  });

  describe("Confirm only removes the songs the card named (ruling R12)", () => {
    /** The playlist after song 1 was removed elsewhere: every song moved up one position. */
    const shifted = () => ({ ...playlist(12), tracks: playlist(12).tracks.slice(1) });

    it("refuses a playlist that changed before Confirm and removes nothing", async () => {
      const deps = fakeDeps({ collections: { get: vi.fn(async () => shifted()) } });
      expect(await confirm(signed, deps)).toEqual(CHANGED);
      expect(deps.collections.removeTracks).not.toHaveBeenCalled();
    });

    it("refuses when the playlist shrank below a signed position, or is gone", async () => {
      const short = depsWith(2);
      expect(await confirm(signed, short)).toEqual(CHANGED);
      expect(short.collections.removeTracks).not.toHaveBeenCalled();
      const gone = fakeDeps();
      expect(await confirm(signed, gone)).toEqual(NOT_FOUND);
      expect(gone.collections.removeTracks).not.toHaveBeenCalled();
    });

    it("runs an unchanged playlist on Confirm with the same positions", async () => {
      const deps = depsWith(12);
      expect(await confirm(signed, deps)).toMatchObject({ ok: true, summary: "Removed 2 songs from the playlist (0 left)." });
      expect(deps.collections.removeTracks).toHaveBeenCalledTimes(1);
      expect(deps.collections.removeTracks).toHaveBeenCalledWith(USER, C, [0, 2]);
    });

    it("also checks right before removing, so execute never removes songs the card did not name", async () => {
      const tool = getTool("remove_from_playlist")!;
      const moved = fakeDeps({ collections: { get: vi.fn(async () => shifted()) } });
      expect(await tool.execute(signed, fakeCtx(), moved)).toEqual(CHANGED);
      expect(moved.collections.removeTracks).not.toHaveBeenCalled();
      const gone = fakeDeps();
      expect(await tool.execute(signed, fakeCtx(), gone)).toEqual(NOT_FOUND);
      expect(gone.collections.removeTracks).not.toHaveBeenCalled();
      const fine = depsWith(12);
      expect(await tool.execute(signed, fakeCtx(), fine)).toMatchObject({ ok: true });
      expect(fine.collections.removeTracks).toHaveBeenCalledWith(USER, C, [0, 2]);
    });

    it("only accepts trackUrls that match the positions one to one", () => {
      const tool = getTool("remove_from_playlist")!;
      expect(tool.parse({ ...signed, trackUrls: ["https://example.com/1"] }).ok).toBe(false);
      expect(tool.parse({ ...signed, positions: [1, 3, 1] }).ok).toBe(false);
      expect(tool.parse({ ...signed, trackUrls: ["https://example.com/1", ""] }).ok).toBe(false);
      expect(tool.parse({ ...signed, trackUrls: ["https://example.com/1", 3] }).ok).toBe(false);
      expect(tool.parse({ ...signed, trackUrls: "https://example.com/1" }).ok).toBe(false);
      expect(tool.parse(signed).ok).toBe(true);
    });
  });

  it("reports a playlist that vanished or positions that held nothing", async () => {
    const tool = getTool("remove_from_playlist")!;
    const gone = depsWith(12, { removeTracks: vi.fn(async () => failure(404, "Collection not found")) });
    expect(await tool.execute({ collectionId: C, positions: [1], trackUrls: ["https://example.com/1"] }, fakeCtx(), gone)).toEqual(NOT_FOUND);
    expect(gone.collections.removeTracks).toHaveBeenCalledTimes(1);
    const nothing = depsWith(12, { removeTracks: async () => ({ ok: true as const, value: { removedCount: 0, totalTracks: 12 } }) });
    expect(await tool.execute({ collectionId: C, positions: [9], trackUrls: ["https://example.com/9"] }, fakeCtx(), nothing)).toMatchObject({ ok: false, error: "invalid" });
  });
});
