import { beforeEach, describe, expect, it, vi } from "vitest";

// The service records telemetry through TelemetryService (Redis, Mongo, child_process): stub it.
const record = vi.fn();
vi.mock("../../services/telemetry", () => ({ TelemetryService: { getInstance: () => ({ record }) } }));

import { ChannelType, PermissionFlagsBits } from "discord.js";
import { UNDO_WINDOW_MS, type QuickSetupInput } from "../../shared/quickSetup";
import { GuildSettingsService } from "../../services/guildSettings";
import {
  applyQuickSetupForGuild,
  fetchRoleMemberCountsBot,
  postableTextChannels,
  undoQuickSetupForGuild
} from "../../services/quickSetup";

const GUILD_ID = "100000000000000001";
const USER_ID = "200000000000000002";
const ROLE = "300000000000000003";
const LEGACY_ROLE = "400000000000000004";

const input = (over: Partial<QuickSetupInput> = {}): QuickSetupInput => ({
  preset: "community",
  djRoleId: ROLE,
  language: "auto",
  textChannel: "keep",
  ...over
});

/** What `getSettings` hands back: a plain stored document, possibly missing keys the schema defaults. */
type Stored = Record<string, unknown>;

/**
 * A stateful stand-in for the settings collection: `getSettings` reads the
 * stored object, `updateSettings` applies the `$set` like Mongo would.
 */
function fakeStore(initial: Stored) {
  const store: Stored = { guildId: GUILD_ID, ...initial };
  const service = GuildSettingsService.getInstance();
  const getSettings = vi.spyOn(service, "getSettings").mockImplementation(async () => store as any);
  const updateSettings = vi.spyOn(service, "updateSettings").mockImplementation(async (_guildId, updates) => {
    Object.assign(store, updates);
    return store as any;
  });
  return { store, getSettings, updateSettings };
}

const guild = (over: Record<string, unknown> = {}) =>
  ({ id: GUILD_ID, name: "Test Server", memberCount: 42, ...over }) as any;

beforeEach(() => {
  vi.restoreAllMocks();
  record.mockReset();
});

describe("applyQuickSetupForGuild", () => {
  it("writes once, as one $set object carrying a discord quickSetup snapshot", async () => {
    const { updateSettings } = fakeStore({ djRoleId: null, permissionConfig: null });

    const result = await applyQuickSetupForGuild(guild(), input(), USER_ID);

    expect(result).toEqual({ ok: true, noop: false });
    expect(updateSettings).toHaveBeenCalledTimes(1);
    const [guildId, set] = updateSettings.mock.calls[0] as [string, Record<string, any>];
    expect(guildId).toBe(GUILD_ID);
    expect(set.quickSetup).toMatchObject({ preset: "community", surface: "discord", appliedBy: USER_ID });
    expect(set.permissionConfig.djRoles).toEqual([ROLE]);
    expect(set).toMatchObject({ djRoleId: ROLE, maxQueueSize: 200, maxSongDuration: 600, defaultVolume: 70, voteSkipPercentage: 50 });
    // Quick setup never touches the 24/7 or fleet state.
    expect(set).not.toHaveProperty("stay247");
    expect(set).not.toHaveProperty("fleet");
  });

  it("snapshots schema defaults for keys the stored document lacks, never null", async () => {
    // A server saved before `language` and `autoplay` existed: only a few keys stored.
    const { updateSettings } = fakeStore({ defaultVolume: 90 });

    await applyQuickSetupForGuild(guild(), input({ preset: "friends", djRoleId: null }), USER_ID);

    const set = updateSettings.mock.calls[0][1] as Record<string, any>;
    expect(set.quickSetup.previous.language).toBe("auto");
    expect(set.quickSetup.previous.autoplay).toBe(false);
    expect(set.quickSetup.previous.defaultVolume).toBe(90);
    expect(set.quickSetup.previous.maxQueueSize).toBe(100);
  });

  it("is ok:false reason db when the write fails, and emits no telemetry", async () => {
    const { updateSettings } = fakeStore({});
    updateSettings.mockResolvedValue(null);

    const result = await applyQuickSetupForGuild(guild(), input(), USER_ID);

    expect(result).toEqual({ ok: false, reason: "db" });
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(record).not.toHaveBeenCalled();
  });

  it("does not write on a no-op (a second Apply keeps the first snapshot)", async () => {
    const { updateSettings, store } = fakeStore({});

    await applyQuickSetupForGuild(guild(), input(), USER_ID);
    expect(updateSettings).toHaveBeenCalledTimes(1);
    const firstSnapshot = store.quickSetup;
    record.mockClear();

    const again = await applyQuickSetupForGuild(guild(), input(), USER_ID);

    expect(again).toEqual({ ok: true, noop: true });
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(store.quickSetup).toBe(firstSnapshot);
    expect(record).not.toHaveBeenCalled();
  });

  it("records a setup_applied guild event", async () => {
    fakeStore({});

    await applyQuickSetupForGuild(guild(), input(), USER_ID);

    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({ kind: "guild", event: "setup_applied", guildId: GUILD_ID, name: "Test Server", memberCount: 42 });
  });

  it("still succeeds when telemetry throws", async () => {
    fakeStore({});
    record.mockImplementation(() => {
      throw new Error("telemetry down");
    });

    await expect(applyQuickSetupForGuild(guild(), input(), USER_ID)).resolves.toEqual({ ok: true, noop: false });
  });

  it("does not hand the stored document's own object to the write (updateSettings deletes keys from what it gets)", async () => {
    const { updateSettings, store } = fakeStore({});
    await applyQuickSetupForGuild(guild(), input(), USER_ID);
    expect(updateSettings.mock.calls[0][1]).not.toBe(store);
  });
});

describe("undoQuickSetupForGuild", () => {
  it("reports none when no setup ran", async () => {
    const { updateSettings } = fakeStore({});
    expect(await undoQuickSetupForGuild(guild())).toEqual({ ok: false, reason: "none" });
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("reports expired past the 7-day window, with no write", async () => {
    const { updateSettings, store } = fakeStore({});
    await applyQuickSetupForGuild(guild(), input(), USER_ID);
    updateSettings.mockClear();
    (store.quickSetup as any).appliedAt = new Date(Date.now() - UNDO_WINDOW_MS - 60_000).toISOString();

    expect(await undoQuickSetupForGuild(guild())).toEqual({ ok: false, reason: "expired" });
    expect(updateSettings).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(1); // the apply only
  });

  it("restores the pre-setup values in one write, keeping a legacy server's DJ role", async () => {
    // Legacy server: a single djRoleId, no permissionConfig.
    const { updateSettings, store } = fakeStore({ djRoleId: LEGACY_ROLE, permissionConfig: null, maxQueueSize: 50, language: "es" });

    await applyQuickSetupForGuild(guild(), input({ djRoleId: ROLE, language: "auto" }), USER_ID);
    expect((store.permissionConfig as any).djRoles).toEqual([LEGACY_ROLE, ROLE]);
    expect(store.maxQueueSize).toBe(200);
    updateSettings.mockClear();
    record.mockClear();

    const result = await undoQuickSetupForGuild(guild());

    expect(result).toEqual({ ok: true, editedSince: false });
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(store).toMatchObject({ djRoleId: LEGACY_ROLE, permissionConfig: null, maxQueueSize: 50, language: "es" });
    expect(store.quickSetup).toMatchObject({ preset: "community", surface: "discord", previous: null });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({ kind: "guild", event: "setup_undone", guildId: GUILD_ID });

    // One level deep: a second undo has nothing left.
    expect(await undoQuickSetupForGuild(guild())).toEqual({ ok: false, reason: "none" });
  });

  it("flags editedSince when settings changed after the apply", async () => {
    const { store } = fakeStore({});
    await applyQuickSetupForGuild(guild(), input(), USER_ID);
    store.maxQueueSize = 321; // edited in the dashboard afterwards

    expect(await undoQuickSetupForGuild(guild())).toEqual({ ok: true, editedSince: true });
  });

  it("is ok:false reason db when the write fails, and emits no undo event", async () => {
    const { updateSettings } = fakeStore({});
    await applyQuickSetupForGuild(guild(), input(), USER_ID);
    record.mockClear();
    updateSettings.mockResolvedValue(null);

    expect(await undoQuickSetupForGuild(guild())).toEqual({ ok: false, reason: "db" });
    expect(record).not.toHaveBeenCalled();
  });
});

describe("fetchRoleMemberCountsBot", () => {
  const withRest = (get: (route: string) => Promise<unknown>) => guild({ client: { rest: { get } } });

  it("reads GET /guilds/{id}/roles/member-counts and returns the counts", async () => {
    const get = vi.fn().mockResolvedValue({ [GUILD_ID]: 42, [ROLE]: 0, "500000000000000005": 7 });
    const counts = await fetchRoleMemberCountsBot(withRest(get));
    expect(get).toHaveBeenCalledWith(`/guilds/${GUILD_ID}/roles/member-counts`);
    expect(counts).toEqual({ [GUILD_ID]: 42, [ROLE]: 0, "500000000000000005": 7 });
  });

  it("is null when the request rejects", async () => {
    const get = vi.fn().mockRejectedValue(new Error("Missing Access"));
    expect(await fetchRoleMemberCountsBot(withRest(get))).toBeNull();
  });

  it("is null when the body is not a plain object", async () => {
    expect(await fetchRoleMemberCountsBot(withRest(async () => null))).toBeNull();
    expect(await fetchRoleMemberCountsBot(withRest(async () => [1, 2]))).toBeNull();
    expect(await fetchRoleMemberCountsBot(withRest(async () => "nope"))).toBeNull();
  });

  it("ignores entries that are not finite numbers", async () => {
    const counts = await fetchRoleMemberCountsBot(withRest(async () => ({ [ROLE]: 3, bad: "x", worse: null, nan: Number.NaN })));
    expect(counts).toEqual({ [ROLE]: 3 });
  });
});

describe("postableTextChannels", () => {
  const SEND_VIEW = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];

  /** A channel whose permissionsFor(me) grants exactly `granted`. */
  const channel = (id: string, name: string, type: ChannelType, granted: bigint[], extra: Record<string, unknown> = {}) => ({
    id,
    name,
    type,
    rawPosition: 0,
    parent: null,
    permissionsFor: () => ({ has: (needed: bigint[]) => needed.every((flag) => granted.includes(flag)) }),
    ...extra
  });

  const guildWith = (channels: ReturnType<typeof channel>[], me: unknown = { id: "bot" }) =>
    guild({ members: { me }, channels: { cache: new Map(channels.map((c) => [c.id, c])) } });

  it("lists text and announcement channels where the bot can view and send", () => {
    const g = guildWith([
      channel("1", "music", ChannelType.GuildText, SEND_VIEW),
      channel("2", "news", ChannelType.GuildAnnouncement, SEND_VIEW),
      channel("3", "no-send", ChannelType.GuildText, [PermissionFlagsBits.ViewChannel]),
      channel("4", "hidden", ChannelType.GuildText, []),
      channel("5", "voice", ChannelType.GuildVoice, SEND_VIEW),
      channel("6", "category", ChannelType.GuildCategory, SEND_VIEW)
    ]);
    expect(postableTextChannels(g)).toEqual([
      { id: "1", name: "music" },
      { id: "2", name: "news" }
    ]);
  });

  it("orders by category, then position", () => {
    const catB = { rawPosition: 2 };
    const catA = { rawPosition: 1 };
    const g = guildWith([
      channel("1", "b-first", ChannelType.GuildText, SEND_VIEW, { rawPosition: 0, parent: catB }),
      channel("2", "a-second", ChannelType.GuildText, SEND_VIEW, { rawPosition: 1, parent: catA }),
      channel("3", "a-first", ChannelType.GuildText, SEND_VIEW, { rawPosition: 0, parent: catA }),
      channel("4", "loose", ChannelType.GuildText, SEND_VIEW, { rawPosition: 5, parent: null })
    ]);
    expect(postableTextChannels(g).map((c) => c.name)).toEqual(["loose", "a-first", "a-second", "b-first"]);
  });

  it("is empty when the bot's own member is missing", () => {
    const g = guildWith([channel("1", "music", ChannelType.GuildText, SEND_VIEW)], null);
    expect(postableTextChannels(g)).toEqual([]);
  });

  it("skips a channel whose permissions cannot be computed", () => {
    const g = guildWith([channel("1", "music", ChannelType.GuildText, SEND_VIEW, { permissionsFor: () => null })]);
    expect(postableTextChannels(g)).toEqual([]);
  });
});
