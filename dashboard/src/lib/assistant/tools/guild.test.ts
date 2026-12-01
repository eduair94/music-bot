import { afterEach, describe, expect, it, vi } from "vitest";
import type { LivePlaybackState, LiveTrack } from "../../../../../shared/fleet";
import { createDefaultConfig, emptyRule, type PermissionConfig } from "../../../../../shared/permissions";
import { SETTINGS_FIELDS } from "../../settings-schema";
import { fakeAccess, fakeCtx, fakeDeps, TEST_GUILD_ID, TEST_USER_ID, type FakeDepsOverrides } from "./fake-deps";
import { SETTING_LABELS } from "./guild";
import { getTool, runTool } from "./registry";
import type { ToolResult } from "./types";

const G = TEST_GUILD_ID;
const OTHER = "333333333333333333";
const VOICE = "444444444444444444";
const ROLE_DJ = "555555555555555555";
const ROLE_MODS = "666666666666666666";
const access = fakeAccess();
const SETTINGS_DENIAL = 'Not allowed: "Server settings" is limited to server admins. Server admins can change this on the dashboard.';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function track(i: number, overrides: Partial<LiveTrack> = {}): LiveTrack {
  return {
    title: `Song ${i}`,
    author: `Artist ${i}`,
    url: `https://example.com/${i}`,
    duration: "3:00",
    durationMs: 180_000,
    requestedBy: { id: TEST_USER_ID, username: "Tester" },
    ...overrides,
  };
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
    currentTrack: track(0, { title: "Now Song", author: "Now Artist" }),
    currentPosition: 30_000,
    positionAt: now,
    queue: [],
    queueSize: 0,
    loopMode: "queue",
    autoplay: true,
    filters: ["nightcore"],
    listeners: 2,
    lastUpdated: now,
    ...overrides,
  };
}

/** `n` songs waiting; like the bot, the snapshot carries at most 50 of them. */
function queueOf(n: number, overrides: Partial<LivePlaybackState> = {}): LivePlaybackState {
  const queue = Array.from({ length: Math.min(n, 50) }, (_, i) => track(i + 1));
  return playback({ queue, queueSize: n, ...overrides });
}

const depsWithQueue = (n: number, overrides: FakeDepsOverrides = {}) => fakeDeps({ readPlayback: vi.fn(async () => queueOf(n)), ...overrides });

function depsWithSettings(settings: Record<string, unknown>, overrides: FakeDepsOverrides = {}) {
  return fakeDeps({
    resolveAccess: vi.fn(async (guildId: string) => fakeAccess({ guildId, settings })),
    settingsDocument: vi.fn(() => ({ ...settings })),
    ...overrides,
  });
}

function depsWithConfig(config: PermissionConfig, overrides: FakeDepsOverrides = {}, accessOverrides: Parameters<typeof fakeAccess>[0] = {}) {
  return fakeDeps({
    resolveAccess: vi.fn(async (guildId: string) => fakeAccess({ guildId, config, ...accessOverrides })),
    ...overrides,
  });
}

/** Default rules, settings for admins only, and a member who is not an admin (controller ruling R1). */
function settingsDeniedDeps(overrides: FakeDepsOverrides = {}) {
  const config = createDefaultConfig();
  config.groups.settings = emptyRule("admins");
  return depsWithConfig(config, overrides, { isAdmin: false });
}

const GUILD_TOOLS = [
  "get_my_permissions",
  "get_permission_rules",
  "get_player",
  "get_settings",
  "list_my_servers",
  "player",
  "set_permission_rule",
  "update_settings",
];

describe("guild tools: registration", () => {
  it("registers the eight guild tools for signed-in members with their kinds", () => {
    const kinds = Object.fromEntries(GUILD_TOOLS.map((name) => [name, getTool(name)?.kind]));
    expect(kinds).toEqual({
      get_my_permissions: "read",
      get_permission_rules: "read",
      get_player: "read",
      get_settings: "read",
      list_my_servers: "read",
      player: "act",
      set_permission_rule: "confirm",
      update_settings: "confirm",
    });
    for (const name of GUILD_TOOLS) expect(getTool(name)?.auth).toBe("session");
  });

  it("asks anonymous visitors to sign in and never looks the server up", async () => {
    const deps = fakeDeps();
    for (const name of GUILD_TOOLS) {
      const ctx = fakeCtx({ user: null, currentGuildId: G });
      const result = await runTool(name, { guildId: G, command: "pause", group: "skip", mode: "dj", changes: { maxVolume: 80 } }, ctx, deps);
      expect(result).toMatchObject({ ok: false, error: "sign_in_required" });
      expect(ctx.events).toContainEqual(expect.objectContaining({ type: "signin" }));
    }
    expect(deps.resolveAccess).not.toHaveBeenCalled();
    expect(deps.listServers).not.toHaveBeenCalled();
  });
});

describe("guild resolution", () => {
  it("uses the default guild from the page", async () => {
    const deps = fakeDeps();
    await runTool("get_player", {}, fakeCtx({ currentGuildId: G }), deps);
    expect(deps.resolveAccess).toHaveBeenLastCalledWith(G);
    await runTool("player", { guildId: "", command: "pause" }, fakeCtx({ currentGuildId: OTHER }), deps);
    expect(deps.resolveAccess).toHaveBeenLastCalledWith(OTHER);
    await runTool("get_my_permissions", { guildId: G }, fakeCtx({ currentGuildId: OTHER }), deps);
    expect(deps.resolveAccess).toHaveBeenLastCalledWith(G);
  });

  it("asks which server when neither the input nor the page names one", async () => {
    const deps = fakeDeps();
    for (const name of GUILD_TOOLS.filter((n) => n !== "list_my_servers")) {
      const result = await runTool(name, { guildId: "", command: "pause", group: "skip", mode: "dj", changes: { maxVolume: 80 } }, fakeCtx(), deps);
      expect(result).toEqual({ ok: false, error: "invalid", summary: "Which server? Use list_my_servers." });
    }
    expect(deps.resolveAccess).not.toHaveBeenCalled();
  });

  it("refuses a guildId that is not a Discord id before looking anything up", async () => {
    const deps = fakeDeps();
    expect(getTool("get_player")).toBeDefined();
    for (const guildId of ["12345", "abc222222222222222", "2222222222222222222222", 42]) {
      expect(await runTool("get_player", { guildId }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.resolveAccess).not.toHaveBeenCalled();
  });

  it("explains when Bypass left the server", async () => {
    const deps = fakeDeps({
      resolveAccess: async () => {
        throw { status: 404, message: "Bypass is not in this server", details: { code: "bot_missing", inviteUrl: null } };
      },
    });
    expect(await runTool("player", { guildId: G, command: "pause" }, fakeCtx(), deps)).toMatchObject({ error: "not_in_server", summary: "Bypass is not in this server" });
    expect(deps.runCommand).not.toHaveBeenCalled();
  });

  it("explains when the member left the server, and asks for sign-in when the session is gone", async () => {
    const notMember = fakeDeps({
      resolveAccess: async () => {
        throw { status: 403, message: "You are not a member of this server" };
      },
    });
    expect(await runTool("get_settings", { guildId: G }, fakeCtx(), notMember)).toMatchObject({ ok: false, error: "not_in_server", summary: "You are not a member of this server" });

    const expired = fakeDeps({
      resolveAccess: async () => {
        throw { status: 401, message: "Unauthorized" };
      },
    });
    const ctx = fakeCtx();
    expect(await runTool("get_player", { guildId: G }, ctx, expired)).toMatchObject({ ok: false, error: "sign_in_required" });
    expect(ctx.events).toContainEqual(expect.objectContaining({ type: "signin" }));
  });
});

describe("list_my_servers", () => {
  it("lists servers with Bypass first, at most 25, small enough to reach the model whole", async () => {
    const servers = Array.from({ length: 30 }, (_, i) => ({
      id: `1000000000000000${String(i).padStart(2, "0")}`,
      name: `${"Server name that goes on and on ".repeat(4)}${i}`,
      hasBypass: i % 2 === 1,
      canManage: i % 3 === 0,
    }));
    const deps = fakeDeps({ listServers: vi.fn(async () => servers) });
    const result = await runTool("list_my_servers", {}, fakeCtx(), deps);
    expect(result.ok).toBe(true);
    const data = result.data as { servers: { id: string; name: string; hasBypass: boolean; canManage: boolean }[]; total: number };
    expect(data.total).toBe(30);
    expect(data.servers).toHaveLength(25);
    expect(data.servers.slice(0, 15).every((s) => s.hasBypass)).toBe(true);
    expect(data.servers.slice(15).every((s) => !s.hasBypass)).toBe(true);
    // Order is otherwise kept as Discord gave it.
    expect(data.servers[0].id).toBe(servers[1].id);
    expect(Object.keys(data.servers[0]).sort()).toEqual(["canManage", "hasBypass", "id", "name"]);
    expect(JSON.stringify(data).length).toBeLessThan(3500);
    expect(result.summary).toContain("30");
  });

  it("reports a lost session as sign-in required", async () => {
    const deps = fakeDeps({
      listServers: vi.fn(async () => {
        throw { status: 401, message: "Unauthorized" };
      }),
    });
    const ctx = fakeCtx();
    expect(await runTool("list_my_servers", {}, ctx, deps)).toMatchObject({ ok: false, error: "sign_in_required" });
    expect(ctx.events).toContainEqual(expect.objectContaining({ type: "signin" }));
  });
});

describe("get_player", () => {
  it("lists the queue with 1-based positions, at most 10", async () => {
    const deps = depsWithQueue(15);
    const result = await runTool("get_player", { guildId: G }, fakeCtx(), deps);
    expect(result.ok).toBe(true);
    const data = result.data as { queue: Record<string, unknown>[]; queueSize: number };
    expect(data.queue).toHaveLength(10);
    expect(data.queue[0]).toEqual({ position: 1, title: "Song 1", author: "Artist 1", requestedBy: "Tester" });
    expect(data.queue[9]).toMatchObject({ position: 10, title: "Song 10" });
    expect(data.queueSize).toBe(15);
    expect(deps.readPlayback).toHaveBeenCalledWith(G, 1);
  });

  it("reports now playing with the live position in seconds, volume, loop, autoplay and filters", async () => {
    const now = Date.now();
    const deps = fakeDeps({ readPlayback: vi.fn(async () => playback({ currentPosition: 30_000, positionAt: now - 5_000 })) });
    const result = await runTool("get_player", { guildId: G }, fakeCtx(), deps);
    expect(result.data).toMatchObject({
      isConnected: true,
      nowPlaying: { title: "Now Song", author: "Now Artist", positionSeconds: 35, durationSeconds: 180, duration: "3:00" },
      volume: 70,
      loop: "queue",
      autoplay: true,
      filters: ["nightcore"],
      queueSize: 0,
    });
    expect(result.summary).toContain("Now Song");
  });

  it("does not move the position of a paused song", async () => {
    const deps = fakeDeps({ readPlayback: vi.fn(async () => playback({ isPaused: true, currentPosition: 30_000, positionAt: Date.now() - 60_000 })) });
    const result = await runTool("get_player", { guildId: G }, fakeCtx(), deps);
    expect(result.data).toMatchObject({ isPaused: true, nowPlaying: { positionSeconds: 30 } });
  });

  it("answers ok with isConnected false when Bypass is not in voice", async () => {
    for (const state of [null, playback({ isConnected: false, currentTrack: undefined })]) {
      const deps = fakeDeps({ readPlayback: vi.fn(async () => state) });
      const result = await runTool("get_player", { guildId: G }, fakeCtx(), deps);
      expect(result).toMatchObject({ ok: true, data: { isConnected: false } });
    }
  });

  it("reads another player when asked", async () => {
    const deps = fakeDeps();
    await runTool("get_player", { guildId: G, instance: 2 }, fakeCtx(), deps);
    expect(deps.readPlayback).toHaveBeenCalledWith(G, 2);
    expect(await runTool("get_player", { guildId: G, instance: 0 }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
  });
});

describe("get_my_permissions", () => {
  it("answers per group exactly like GET /me", async () => {
    const config = createDefaultConfig();
    config.groups.skip.mode = "dj";
    const deps = depsWithConfig(config, {}, { isAdmin: false });
    const result = await runTool("get_my_permissions", { guildId: G }, fakeCtx(), deps);
    expect(result.ok).toBe(true);
    const groups = (result.data as { groups: Record<string, { ok: boolean; reason?: string }> }).groups;
    expect(Object.keys(groups)).toHaveLength(10);
    expect(groups.play).toEqual({ ok: true });
    expect(groups.skip).toEqual({ ok: false, reason: '"Skip" is limited to DJs. Server admins can change this on the dashboard.' });
    expect(groups.settings).toEqual({ ok: false, reason: '"Server settings" is limited to server admins. Server admins can change this on the dashboard.' });
    expect(result.summary).toContain("Skip");
  });

  it("counts a member alone with Bypass as a DJ", async () => {
    const config = createDefaultConfig();
    config.groups.skip.mode = "dj";
    const deps = depsWithConfig(config, { aloneWithAnyInstance: vi.fn(async () => true) }, { isAdmin: false, voiceChannelId: VOICE });
    const result = await runTool("get_my_permissions", { guildId: G }, fakeCtx(), deps);
    expect((result.data as { groups: Record<string, { ok: boolean }> }).groups.skip).toEqual({ ok: true });
    expect(deps.aloneWithAnyInstance).toHaveBeenCalledWith(expect.objectContaining({ guildId: G, voiceChannelId: VOICE }));
  });
});

describe("get_settings", () => {
  it("returns only the settings the dashboard can change", async () => {
    const deps = depsWithSettings({ _id: "x", guildId: G, maxVolume: 90, language: "es", premium: { tier: "basic" }, totalSongsPlayed: 5, permissionConfig: {} });
    const result = await runTool("get_settings", { guildId: G }, fakeCtx(), deps);
    expect(result.ok).toBe(true);
    expect((result.data as { settings: Record<string, unknown> }).settings).toEqual({ maxVolume: 90, language: "es" });
  });

  it("keeps long lists small and says they were shortened", async () => {
    const songs = Array.from({ length: 500 }, (_, i) => `${"a very long blocked song title ".repeat(5)}${i}`);
    const deps = depsWithSettings({ maxVolume: 100, blacklistedSongs: songs });
    const result = await runTool("get_settings", { guildId: G }, fakeCtx(), deps);
    const data = result.data as { settings: { blacklistedSongs: string[] }; shortened: Record<string, number> };
    expect(JSON.stringify(data).length).toBeLessThan(3500);
    expect(data.settings.blacklistedSongs.length).toBeLessThan(500);
    expect(data.shortened).toEqual({ blacklistedSongs: 500 });
    expect(result.summary).toContain("/servers/");
  });
});

describe("get_permission_rules", () => {
  it("summarizes each group's mode with role names", async () => {
    const config = createDefaultConfig();
    config.djRoles = [ROLE_DJ];
    config.groups.skip = { ...emptyRule("dj"), allowRoles: [ROLE_MODS] };
    config.groups.volume = { ...emptyRule("everyone"), denyRoles: ["777777777777777777"] };
    const deps = depsWithConfig(config, {
      guildRoles: vi.fn(async () => [
        { id: ROLE_DJ, name: "DJ" },
        { id: ROLE_MODS, name: "Mods" },
      ]),
    });
    const result = await runTool("get_permission_rules", { guildId: G }, fakeCtx(), deps);
    expect(result.ok).toBe(true);
    const data = result.data as { djRoles: string[]; groups: Record<string, Record<string, unknown>> };
    expect(data.djRoles).toEqual(["DJ"]);
    expect(data.groups.skip).toEqual({ label: "Skip", mode: "DJs only", allowRoles: ["Mods"] });
    expect(data.groups.settings).toEqual({ label: "Server settings", mode: "admins only" });
    // A role that no longer exists shows up as its id rather than vanishing.
    expect(data.groups.volume).toEqual({ label: "Volume", mode: "everyone", denyRoles: ["777777777777777777"] });
    expect(deps.guildRoles).toHaveBeenCalledWith(G);
    expect(result.summary).toContain("Skip: DJs only");
  });
});

describe("needs the settings group to read or change settings", () => {
  it("refuses every settings and permission-rule tool without the settings group", async () => {
    const deps = settingsDeniedDeps();
    const ctx = fakeCtx();
    const calls: [string, Record<string, unknown>][] = [
      ["get_settings", { guildId: G }],
      ["update_settings", { guildId: G, changes: { maxVolume: 80 } }],
      ["get_permission_rules", { guildId: G }],
      ["set_permission_rule", { guildId: G, group: "skip", mode: "dj" }],
    ];
    for (const [name, input] of calls) {
      expect(await runTool(name, input, ctx, deps)).toEqual({ ok: false, error: "not_allowed", summary: SETTINGS_DENIAL });
    }
    expect(ctx.events.some((e) => e.type === "confirm")).toBe(false);
    expect(deps.settingsDocument).not.toHaveBeenCalled();
    expect(deps.guildRoles).not.toHaveBeenCalled();
    expect(deps.signConfirm).not.toHaveBeenCalled();
  });

  it("checks the settings group again when a confirmed change runs", async () => {
    const deps = settingsDeniedDeps();
    const settings = getTool("update_settings")!;
    const rule = getTool("set_permission_rule")!;
    expect(await settings.execute({ guildId: G, changes: { maxVolume: 80 } }, fakeCtx(), deps)).toEqual({ ok: false, error: "not_allowed", summary: SETTINGS_DENIAL });
    expect(await rule.execute({ guildId: G, group: "skip", mode: "dj" }, fakeCtx(), deps)).toEqual({ ok: false, error: "not_allowed", summary: SETTINGS_DENIAL });
    expect(deps.applySettings).not.toHaveBeenCalled();
    expect(deps.savePermissionConfig).not.toHaveBeenCalled();
  });

  it("lets a member through when the rules allow their role", async () => {
    const config = createDefaultConfig();
    config.groups.settings = { ...emptyRule("admins"), allowRoles: [ROLE_MODS] };
    const deps = depsWithConfig(config, {}, { isAdmin: false, roleIds: [ROLE_MODS] });
    expect(await runTool("get_settings", { guildId: G }, fakeCtx(), deps)).toMatchObject({ ok: true });
  });
});

describe("player", () => {
  it("runs volume directly with the number the member asked for", async () => {
    const deps = fakeDeps();
    await runTool("player", { guildId: G, command: "volume", volume: 40 }, fakeCtx(), deps);
    expect(deps.runCommand).toHaveBeenCalledWith(access, "volume", { volume: 40 }, undefined);
  });

  it("turns seek seconds into the bus's milliseconds", async () => {
    const deps = fakeDeps();
    await runTool("player", { guildId: G, command: "seek", seekSeconds: 90 }, fakeCtx(), deps);
    expect(deps.runCommand).toHaveBeenCalledWith(access, "seek", { position: 90_000 }, undefined);
  });

  it("sends each command only its own parameters", async () => {
    const deps = fakeDeps();
    const cases: [Record<string, unknown>, string, Record<string, unknown>, number | undefined][] = [
      [{ command: "skip", volume: 40, query: "ignored" }, "skip", {}, undefined],
      [{ command: "play", query: "  blinding lights  ", instance: 2 }, "play", { query: "blinding lights" }, 2],
      [{ command: "filter", effect: "nightcore", enabled: true }, "filter", { name: "nightcore", enabled: true }, undefined],
      [{ command: "loop", loopMode: "track" }, "loop", { loopMode: "track" }, undefined],
      [{ command: "autoplay", enabled: false }, "autoplay", { enabled: false }, undefined],
      [{ command: "move", from: 5, to: 1 }, "move", { from: 5, to: 1 }, undefined],
      [{ command: "skipto", position: 4, seekSeconds: 10 }, "skipto", { position: 4 }, undefined],
      [{ command: "remove", position: 2 }, "remove", { position: 2 }, undefined],
      [{ command: "shuffle" }, "shuffle", {}, undefined],
    ];
    for (const [input, command, params, instance] of cases) {
      await runTool("player", { guildId: G, ...input }, fakeCtx(), deps);
      expect(deps.runCommand).toHaveBeenLastCalledWith(access, command, params, instance);
    }
  });

  it("asks the member to join voice before join", async () => {
    const deps = fakeDeps();
    expect(await runTool("player", { guildId: G, command: "join" }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid", summary: "Join a voice channel in Discord first." });
    expect(deps.runCommand).not.toHaveBeenCalled();
  });

  it("joins the member's own voice channel", async () => {
    const inVoice = fakeAccess({ voiceChannelId: VOICE });
    const deps = fakeDeps({ resolveAccess: vi.fn(async () => inVoice) });
    await runTool("player", { guildId: G, command: "join" }, fakeCtx(), deps);
    expect(deps.runCommand).toHaveBeenCalledWith(inVoice, "join", { voiceChannelId: VOICE }, undefined);
  });

  it("reports the server's denial reason", async () => {
    const deps = fakeDeps({ runCommand: vi.fn(async () => ({ ok: false, status: 403, message: "Forbidden", reason: "Only DJs can skip", group: "skip" as const })) });
    expect(await runTool("player", { guildId: G, command: "skip" }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "not_allowed", summary: "Not allowed: Only DJs can skip" });
  });

  it("passes other failures on with the bot's message", async () => {
    const deps = fakeDeps({ runCommand: vi.fn(async () => ({ ok: false, status: 400, message: "Nothing is playing" })) });
    expect(await runTool("player", { guildId: G, command: "pause" }, fakeCtx(), deps)).toEqual({ ok: false, error: "failed", summary: "Nothing is playing" });
  });

  it("reports a command the bot never answered as bot_offline, never as done (final review A)", async () => {
    const queued = vi.fn(async () => ({ ok: true, status: 200, message: "Command queued", queued: true, commandId: "c1" }));
    const expected = { ok: false, error: "bot_offline", summary: "Bypass did not answer; the command is waiting and may not run." };
    expect(await runTool("player", { guildId: G, command: "skip" }, fakeCtx(), fakeDeps({ runCommand: queued }))).toEqual(expected);
    // The Confirm endpoint runs `execute` directly: a confirmed stop the bot never picked up is not done either.
    expect(await getTool("player")!.execute({ guildId: G, command: "stop" }, fakeCtx(), fakeDeps({ runCommand: queued }))).toEqual(expected);
  });

  it("treats empty optional fields as left out (final review C)", async () => {
    const deps = fakeDeps();
    const cases: [Record<string, unknown>, string, Record<string, unknown>][] = [
      [{ command: "skip", query: "" }, "skip", {}],
      [{ command: "skip", query: "   ", effect: "", positions: [] }, "skip", {}],
      [{ command: "pause", loopMode: "", effect: "" }, "pause", {}],
      [{ command: "remove", position: 2, positions: [] }, "remove", { position: 2 }],
      [{ command: "filter", effect: "nightcore", enabled: true, query: "" }, "filter", { name: "nightcore", enabled: true }],
    ];
    for (const [input, command, params] of cases) {
      expect(await runTool("player", { guildId: G, ...input }, fakeCtx(), deps), JSON.stringify(input)).toMatchObject({ ok: true });
      expect(deps.runCommand).toHaveBeenLastCalledWith(access, command, params, undefined);
    }
    // Still required where the command needs them.
    expect(await runTool("player", { guildId: G, command: "play", query: "" }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid", summary: expect.stringContaining("play needs") });
    expect(await runTool("player", { guildId: G, command: "remove", positions: [] }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid", summary: expect.stringContaining("remove needs") });
  });

  it("says the volume range it actually accepts (final review C)", async () => {
    const deps = fakeDeps();
    const refused = await runTool("player", { guildId: G, command: "volume", volume: 1001 }, fakeCtx(), deps);
    expect(refused).toMatchObject({ ok: false, error: "invalid", summary: expect.stringContaining("0 to 1000") });
    // Up to 1000 passes: the server clamps it to the server's max volume, as for the dashboard.
    expect(await runTool("player", { guildId: G, command: "volume", volume: 150 }, fakeCtx(), deps)).toMatchObject({ ok: true });
    expect(deps.runCommand).toHaveBeenLastCalledWith(access, "volume", { volume: 150 }, undefined);
  });

  it("relays the bot's answer and passes its data through", async () => {
    const data = { results: [{ title: "Blinding Lights", author: "The Weeknd", url: "https://youtu.be/x", duration: "3:20" }] };
    const deps = fakeDeps({ runCommand: vi.fn(async () => ({ ok: true, status: 200, message: "Added Blinding Lights", data })) });
    expect(await runTool("player", { guildId: G, command: "play", query: "blinding lights" }, fakeCtx(), deps)).toEqual({ ok: true, summary: "Added Blinding Lights", data });
  });

  it("refuses unusable input before looking anything up", async () => {
    const deps = fakeDeps();
    expect(getTool("player")).toBeDefined();
    const bad: Record<string, unknown>[] = [
      { command: "dance" },
      { command: "volume" },
      { command: "volume", volume: "loud" },
      { command: "volume", volume: -5 },
      { command: "seek", seekSeconds: -1 },
      { command: "play", query: "   " },
      { command: "play", query: "x".repeat(501) },
      { command: "remove" },
      { command: "remove", positions: [0] },
      { command: "remove", positions: [1.5] },
      { command: "move", from: 2 },
      { command: "skipto", position: 0 },
      { command: "loop", loopMode: "forever" },
      { command: "filter", effect: "bassboost" },
      { command: "pause", instance: 99 },
    ];
    for (const input of bad) {
      expect(await runTool("player", { guildId: G, ...input }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(deps.resolveAccess).not.toHaveBeenCalled();
  });

  it("gives play 20 seconds and everything else 8", () => {
    const tool = getTool("player")!;
    expect(tool.timeoutMs?.({ guildId: G, command: "play", query: "x" })).toBe(20_000);
    expect(tool.timeoutMs?.({ guildId: G, command: "skip" })).toBe(8_000);
  });

  it("puts stop behind a confirm card and does not run it", async () => {
    const ctx = fakeCtx();
    const deps = depsWithQueue(12);
    const r = await runTool("player", { guildId: G, command: "stop" }, ctx, deps);
    expect(r).toMatchObject({ ok: true, status: "awaiting_confirmation" });
    expect(ctx.events).toContainEqual(expect.objectContaining({ type: "confirm", title: "Stop and clear the queue (12 songs)" }));
    expect(deps.runCommand).not.toHaveBeenCalled();
    expect(deps.previewCommand).toHaveBeenCalledWith(access, "stop", {}, undefined);
  });

  it("titles the clear and leave cards", async () => {
    const ctx = fakeCtx();
    const deps = depsWithQueue(1);
    await runTool("player", { guildId: G, command: "clear" }, ctx, deps);
    await runTool("player", { guildId: G, command: "leave" }, ctx, deps);
    const titles = ctx.events.filter((e) => e.type === "confirm").map((e) => (e as { title: string }).title);
    expect(titles).toEqual(["Clear the queue (1 song)", "Disconnect Bypass from voice"]);
    expect(deps.runCommand).not.toHaveBeenCalled();
  });

  it("leaves the song count off the stop and clear cards when the queue cannot be read (final review E)", async () => {
    for (const readPlayback of [vi.fn(async () => null), vi.fn(async () => Promise.reject(new Error("redis down")))]) {
      const ctx = fakeCtx();
      const deps = fakeDeps({ readPlayback });
      await runTool("player", { guildId: G, command: "stop" }, ctx, deps);
      await runTool("player", { guildId: G, command: "clear" }, ctx, deps);
      const titles = ctx.events.filter((e) => e.type === "confirm").map((e) => (e as { title: string }).title);
      expect(titles).toEqual(["Stop and clear the queue", "Clear the queue"]);
    }
    // An empty queue that was read is still worth saying.
    const ctx = fakeCtx();
    await runTool("player", { guildId: G, command: "clear" }, ctx, depsWithQueue(0));
    expect(ctx.events).toContainEqual(expect.objectContaining({ type: "confirm", title: "Clear the queue (0 songs)" }));
  });

  it("removes one song directly and several only after confirm", async () => {
    const deps = depsWithQueue(12);
    const one = fakeCtx();
    expect(await runTool("player", { guildId: G, command: "remove", positions: [3] }, one, deps)).toMatchObject({ ok: true });
    expect(deps.runCommand).toHaveBeenCalledWith(access, "remove", { position: 3 }, undefined);
    expect(one.events.some((e) => e.type === "confirm")).toBe(false);

    vi.mocked(deps.runCommand).mockClear();
    const several = fakeCtx();
    expect(await runTool("player", { guildId: G, command: "remove", positions: [3, 4, 3] }, several, deps)).toMatchObject({ ok: true, status: "awaiting_confirmation" });
    expect(several.events).toContainEqual(
      expect.objectContaining({ type: "confirm", title: "Remove 2 songs from the queue", lines: ["3. Song 3 by Artist 3", "4. Song 4 by Artist 4"] }),
    );
    expect(deps.previewCommand).toHaveBeenCalledWith(access, "remove", { positions: [3, 4] }, undefined);
    expect(deps.runCommand).not.toHaveBeenCalled();
  });

  describe("multi-remove Confirm only removes the songs the card named (ruling R12)", () => {
    const signedArgs = { guildId: G, command: "remove", positions: [3, 4], trackUrls: ["https://example.com/3", "https://example.com/4"] };
    /** The queue after the song playing now ended: every song moved up one position. */
    const shifted = () => playback({ queue: Array.from({ length: 11 }, (_, i) => track(i + 2)), queueSize: 11 });

    /** What the Confirm endpoint does with signed args: parse, prepare again, then execute. */
    async function confirm(args: unknown, deps: ReturnType<typeof fakeDeps>): Promise<ToolResult> {
      const tool = getTool("player")!;
      const parsed = tool.parse(args);
      if (!parsed.ok) return { ok: false, error: "invalid", summary: parsed.error };
      const ctx = fakeCtx();
      const prepared = await tool.prepare!(parsed.value, ctx, deps);
      return "card" in prepared ? tool.execute(parsed.value, ctx, deps) : prepared;
    }

    it("signs the URL of each song the card names", async () => {
      const deps = depsWithQueue(12);
      await runTool("player", { guildId: G, command: "remove", positions: [4, 3] }, fakeCtx(), deps);
      expect(deps.signConfirm).toHaveBeenCalledWith({
        userId: TEST_USER_ID,
        tool: "player",
        args: { guildId: G, command: "remove", positions: [4, 3], trackUrls: ["https://example.com/4", "https://example.com/3"] },
      });
    });

    it("refuses a queue that moved before Confirm and removes nothing", async () => {
      const deps = fakeDeps({ readPlayback: vi.fn(async () => shifted()) });
      expect(await confirm(signedArgs, deps)).toEqual({ ok: false, error: "invalid", summary: "The queue moved; ask again." });
      expect(deps.runCommand).not.toHaveBeenCalled();
    });

    it("refuses on Confirm when the queue cannot be read", async () => {
      for (const readPlayback of [vi.fn(async () => null), vi.fn(async () => Promise.reject(new Error("redis down")))]) {
        const deps = fakeDeps({ readPlayback });
        expect(await confirm(signedArgs, deps)).toEqual({ ok: false, error: "invalid", summary: "The queue moved; ask again." });
        expect(deps.runCommand).not.toHaveBeenCalled();
      }
    });

    it("runs an unchanged queue on Confirm with the same positions", async () => {
      const deps = depsWithQueue(12);
      expect(await confirm(signedArgs, deps)).toEqual({ ok: true, summary: "Done" });
      expect(deps.runCommand).toHaveBeenCalledTimes(1);
      expect(deps.runCommand).toHaveBeenCalledWith(access, "remove", { positions: [3, 4] }, undefined);
    });

    it("never executes a multi-remove whose songs were not verified", async () => {
      const tool = getTool("player")!;
      const parsed = tool.parse(signedArgs);
      if (!parsed.ok) throw new Error(parsed.error);
      const moved = fakeDeps({ readPlayback: vi.fn(async () => shifted()) });
      expect(await tool.execute(parsed.value, fakeCtx(), moved)).toMatchObject({ ok: false, summary: "The queue moved; ask again." });
      const unsigned = depsWithQueue(12);
      expect(await tool.execute({ guildId: G, command: "remove", positions: [3, 4] }, fakeCtx(), unsigned)).toMatchObject({ ok: false, summary: "The queue moved; ask again." });
      expect(moved.runCommand).not.toHaveBeenCalled();
      expect(unsigned.runCommand).not.toHaveBeenCalled();
    });

    it("refuses to make a card it could not verify later", async () => {
      const unreadable = fakeDeps({ readPlayback: vi.fn(async () => null) });
      expect(await runTool("player", { guildId: G, command: "remove", positions: [1, 2] }, fakeCtx(), unreadable)).toEqual({
        ok: false,
        error: "invalid",
        summary: "Bypass's queue cannot be read right now; try again in a moment.",
      });
      // The bot's snapshot carries the first 50 songs only; the dashboard cannot reach past them either.
      const long = depsWithQueue(80);
      expect(await runTool("player", { guildId: G, command: "remove", positions: [2, 60] }, fakeCtx(), long)).toEqual({
        ok: false,
        error: "invalid",
        summary: "Only the first 50 songs in the queue can be removed from here.",
      });
      expect(unreadable.signConfirm).not.toHaveBeenCalled();
      expect(long.signConfirm).not.toHaveBeenCalled();
    });

    it("only accepts trackUrls that match the remove positions one to one", () => {
      const tool = getTool("player")!;
      expect(tool.parse({ ...signedArgs, trackUrls: ["https://example.com/3"] }).ok).toBe(false);
      expect(tool.parse({ ...signedArgs, positions: [3, 4, 3] }).ok).toBe(false);
      expect(tool.parse({ guildId: G, command: "skip", trackUrls: ["https://example.com/3"] }).ok).toBe(false);
      expect(tool.parse({ ...signedArgs, trackUrls: ["https://example.com/3", ""] }).ok).toBe(false);
      expect(tool.parse(signedArgs).ok).toBe(true);
      expect(JSON.stringify(tool.inputSchema)).not.toContain("trackUrls");
    });
  });

  it("refuses to remove past the end of the queue", async () => {
    const deps = depsWithQueue(5);
    expect(await runTool("player", { guildId: G, command: "remove", positions: [4, 9] }, fakeCtx(), deps)).toEqual({
      ok: false,
      error: "invalid",
      summary: "Position 9 is past the end of the queue (5 songs).",
    });
  });

  it("refuses on the confirm path whatever the dashboard would refuse", async () => {
    const denied = depsWithQueue(3, { previewCommand: vi.fn(async () => ({ ok: false as const, status: 403 as const, message: "Forbidden" as const, reason: "Only DJs can stop", group: "stop_leave" as const })) });
    const ctx = fakeCtx();
    expect(await runTool("player", { guildId: G, command: "stop" }, ctx, denied)).toEqual({ ok: false, error: "not_allowed", summary: "Not allowed: Only DJs can stop" });
    const bad = depsWithQueue(3, { previewCommand: vi.fn(async () => ({ ok: false as const, status: 400 as const, message: "Invalid command" })) });
    expect(await runTool("player", { guildId: G, command: "clear" }, ctx, bad)).toEqual({ ok: false, error: "invalid", summary: "Invalid command" });
    expect(ctx.events.some((e) => e.type === "confirm")).toBe(false);
  });

  it("signs the server it resolved, so the Confirm button acts on the same one", async () => {
    const deps = depsWithQueue(2);
    await runTool("player", { guildId: "", command: "stop", instance: 2 }, fakeCtx({ currentGuildId: G }), deps);
    expect(deps.signConfirm).toHaveBeenCalledWith({ userId: TEST_USER_ID, tool: "player", args: { guildId: G, command: "stop", instance: 2 } });
    expect(deps.readPlayback).toHaveBeenCalledWith(G, 2);
  });

  it("runs a confirmed stop through the dashboard's command path", async () => {
    const deps = fakeDeps({ runCommand: vi.fn(async () => ({ ok: true, status: 200, message: "Stopped" })) });
    expect(await getTool("player")!.execute({ guildId: G, command: "stop" }, fakeCtx(), deps)).toEqual({ ok: true, summary: "Stopped" });
    expect(deps.runCommand).toHaveBeenCalledWith(access, "stop", {}, undefined);
  });
});

describe("update_settings", () => {
  it("shows settings changes as before → after lines and refuses invalid ones", async () => {
    const ctx = fakeCtx();
    const deps = depsWithSettings({ maxVolume: 100, defaultVolume: 90 });
    await runTool("update_settings", { guildId: G, changes: { maxVolume: 80 } }, ctx, deps);
    expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({ title: "Change server settings", lines: ["Max volume: 100 → 80", "Default volume: 90 → 80"] });
    expect(deps.applySettings).not.toHaveBeenCalled();
    expect(await runTool("update_settings", { guildId: G, changes: { maxVolume: 0 } }, fakeCtx(), deps)).toEqual({
      ok: false,
      error: "invalid",
      summary: "maxVolume: Expected a whole number from 1 to 100",
    });
  });

  it("accepts the model's list of field/value pairs and signs plain values", async () => {
    const ctx = fakeCtx();
    const deps = depsWithSettings({ maxVolume: 100, language: "en", djRoleId: ROLE_DJ, announceNowPlaying: true, allowedVoiceChannels: [] });
    const changes = [
      { field: "maxVolume", value: "80" },
      { field: "language", value: "es" },
      { field: "djRoleId", value: "null" },
      { field: "announceNowPlaying", value: "false" },
      { field: "allowedVoiceChannels", value: `[${VOICE}]` },
    ];
    expect(await runTool("update_settings", { guildId: G, changes }, ctx, deps)).toMatchObject({ ok: true, status: "awaiting_confirmation" });
    expect(deps.signConfirm).toHaveBeenCalledWith({
      userId: TEST_USER_ID,
      tool: "update_settings",
      args: { guildId: G, changes: { maxVolume: 80, language: "es", djRoleId: null, announceNowPlaying: false, allowedVoiceChannels: [VOICE] } },
    });
    expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({
      lines: ["Max volume: 100 → 80", "Language: en → es", `DJ role: ${ROLE_DJ} → (none)`, "Announce now playing: on → off", `Voice channels: (none) → ${VOICE}`],
    });
  });

  it("reads the input claude-haiku-5-5 actually wrote for a settings request (captured 2026-11-28)", async () => {
    const deps = depsWithSettings({ maxVolume: 100, defaultVolume: 90, announceNowPlaying: true, language: "en", blacklistedSongs: ["baby shark"] });
    const input = JSON.parse(
      '{"guildId":"222222222222222222","changes":[{"field":"maxVolume","value":"80"},{"field":"defaultVolume","value":"80"},' +
        '{"field":"announceNowPlaying","value":"false"},{"field":"language","value":"\\"es\\""},' +
        '{"field":"blacklistedSongs","value":"[\\"baby shark\\",\\"Gangnam Style\\"]"}]}',
    );
    const ctx = fakeCtx();
    expect(await runTool("update_settings", input, ctx, deps)).toMatchObject({ ok: true, status: "awaiting_confirmation" });
    expect(vi.mocked(deps.signConfirm).mock.calls[0][0].args).toEqual({
      guildId: G,
      changes: { maxVolume: 80, defaultVolume: 80, announceNowPlaying: false, language: "es", blacklistedSongs: ["baby shark", "Gangnam Style"] },
    });
    expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({
      lines: ["Max volume: 100 → 80", "Default volume: 90 → 80", "Announce now playing: on → off", "Language: en → es", "Blocked songs: baby shark → baby shark, Gangnam Style"],
    });
  });

  it("offers every changeable setting to the model, each with a label", () => {
    const schema = getTool("update_settings")!.inputSchema as { properties: { changes: { items: { properties: { field: { enum: string[] } } } } } };
    expect(schema.properties.changes.items.properties.field.enum).toEqual(Object.keys(SETTINGS_FIELDS));
    for (const key of Object.keys(SETTINGS_FIELDS)) expect(SETTING_LABELS[key]).toBeTruthy();
  });

  it("summarizes long list changes instead of printing every entry", async () => {
    const before = Array.from({ length: 30 }, (_, i) => `song ${i}`);
    const after = [...before.slice(1), "new song"];
    const ctx = fakeCtx();
    await runTool("update_settings", { guildId: G, changes: { blacklistedSongs: after } }, ctx, depsWithSettings({ blacklistedSongs: before }));
    const card = ctx.events.find((e) => e.type === "confirm") as { lines: string[] };
    expect(card.lines).toEqual(["Blocked songs: 30 entries → 30 entries (added new song; removed song 0)"]);
  });

  it("refuses repeated, unknown and read-only fields, and changes that change nothing", async () => {
    const deps = depsWithSettings({ maxVolume: 100 });
    const twice = [
      { field: "maxVolume", value: "80" },
      { field: "maxVolume", value: "70" },
    ];
    expect(await runTool("update_settings", { guildId: G, changes: twice }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid", summary: "maxVolume is listed twice." });
    expect(await runTool("update_settings", { guildId: G, changes: { premium: true } }, fakeCtx(), deps)).toEqual({
      ok: false,
      error: "invalid",
      summary: "premium: This setting cannot be changed here",
    });
    expect(await runTool("update_settings", { guildId: G, changes: { maxVolume: 100 } }, fakeCtx(), deps)).toEqual({ ok: false, error: "invalid", summary: "Nothing would change." });
    expect(await runTool("update_settings", { guildId: G, changes: [] }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
    expect(deps.signConfirm).not.toHaveBeenCalled();
  });

  it("applies a confirmed change through the dashboard's settings write and reports it", async () => {
    const deps = fakeDeps({ applySettings: vi.fn(async () => ({ ok: true as const, settings: {}, changed: ["maxVolume", "defaultVolume"] })) });
    const result = await getTool("update_settings")!.execute({ guildId: G, changes: { maxVolume: 80 } }, fakeCtx(), deps);
    expect(result).toEqual({ ok: true, summary: "Saved: Max volume, Default volume." });
    expect(deps.applySettings).toHaveBeenCalledWith(access, { maxVolume: 80 });

    const refused = fakeDeps({ applySettings: vi.fn(async () => ({ ok: false as const, errors: { maxVolume: "Expected a whole number from 1 to 100" } })) });
    expect(await getTool("update_settings")!.execute({ guildId: G, changes: { maxVolume: 0 } }, fakeCtx(), refused)).toEqual({
      ok: false,
      error: "invalid",
      summary: "maxVolume: Expected a whole number from 1 to 100",
    });
  });
});

describe("set_permission_rule", () => {
  it("describes a permission change and warns when no DJ role exists", async () => {
    const ctx = fakeCtx();
    const deps = fakeDeps();
    await runTool("set_permission_rule", { guildId: G, group: "skip", mode: "dj" }, ctx, deps);
    const card = ctx.events.find((e) => e.type === "confirm") as { title: string; lines: string[] };
    expect(card.title).toBe("Skip rule");
    expect(card.lines).toContain("Skip: everyone → DJs only");
    expect(card.lines).toContain("No DJ role is set, so only admins will pass.");
    expect(deps.savePermissionConfig).not.toHaveBeenCalled();
  });

  it("does not warn when a DJ role exists", async () => {
    const config = createDefaultConfig();
    config.djRoles = [ROLE_DJ];
    const ctx = fakeCtx();
    await runTool("set_permission_rule", { guildId: G, group: "volume", mode: "admins" }, ctx, depsWithConfig(config));
    const card = ctx.events.find((e) => e.type === "confirm") as { lines: string[] };
    expect(card.lines).toEqual(["Volume: everyone → admins only"]);
  });

  it("resolves role names and ids and replaces that group's list", async () => {
    const config = createDefaultConfig();
    config.groups.skip.allowRoles = [ROLE_DJ];
    const deps = depsWithConfig(config, {
      guildRoles: vi.fn(async () => [
        { id: ROLE_DJ, name: "DJ" },
        { id: ROLE_MODS, name: "Mods" },
      ]),
    });
    const ctx = fakeCtx({ currentGuildId: G });
    await runTool("set_permission_rule", { guildId: "", group: "skip", allowRoles: ["@mods"], denyRoles: [ROLE_DJ] }, ctx, deps);
    expect(ctx.events.find((e) => e.type === "confirm")).toMatchObject({ title: "Skip rule", lines: ["Allowed roles: DJ → Mods", "Denied roles: (none) → DJ"] });
    expect(deps.signConfirm).toHaveBeenCalledWith({
      userId: TEST_USER_ID,
      tool: "set_permission_rule",
      args: { guildId: G, group: "skip", allowRoles: [ROLE_MODS], denyRoles: [ROLE_DJ] },
    });
  });

  it("refuses unknown role names", async () => {
    const deps = fakeDeps({ guildRoles: vi.fn(async () => [{ id: ROLE_DJ, name: "DJ" }]) });
    expect(await runTool("set_permission_rule", { guildId: G, group: "skip", allowRoles: ["Ghosts"] }, fakeCtx(), deps)).toEqual({
      ok: false,
      error: "invalid",
      summary: "Unknown role: Ghosts",
    });
    expect(deps.signConfirm).not.toHaveBeenCalled();
  });

  it("refuses a role name two roles share, and a change that changes nothing", async () => {
    const deps = fakeDeps({
      guildRoles: vi.fn(async () => [
        { id: ROLE_DJ, name: "DJ" },
        { id: ROLE_MODS, name: "dj" },
      ]),
    });
    expect(await runTool("set_permission_rule", { guildId: G, group: "skip", allowRoles: ["Dj"] }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
    expect(await runTool("set_permission_rule", { guildId: G, group: "skip", mode: "everyone" }, fakeCtx(), deps)).toEqual({ ok: false, error: "invalid", summary: "Nothing would change." });
    expect(await runTool("set_permission_rule", { guildId: G, group: "dance", mode: "dj" }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "invalid" });
  });

  it("saves the validated configuration when confirmed", async () => {
    const deps = fakeDeps();
    const result: ToolResult = await getTool("set_permission_rule")!.execute({ guildId: G, group: "skip", mode: "dj" }, fakeCtx(), deps);
    expect(result).toMatchObject({ ok: true });
    const expected = createDefaultConfig();
    expected.groups.skip.mode = "dj";
    expect(deps.savePermissionConfig).toHaveBeenCalledWith(access, expected);
  });
});
