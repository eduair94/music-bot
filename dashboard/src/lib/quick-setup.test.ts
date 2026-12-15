import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveConfig } from "../../../shared/permissions";
import { UNDO_WINDOW_MS, buildApply } from "../../../shared/quickSetup";
import { DEFAULT_MAX_QUEUE_SIZE } from "../../../shared/queueLimits";

// The module under test is server-only and talks to Mongo, Redis and Discord:
// replace each of those, keep the real permission/preset logic.
vi.mock("server-only", () => ({}));
vi.mock("./guild-access", () => ({ checkGroup: vi.fn() }));
vi.mock("./discord", () => ({
  fetchGuildRoles: vi.fn(),
  fetchRoleMemberCounts: vi.fn(),
  fetchBotPostableTextChannels: vi.fn()
}));
vi.mock("./redis", () => ({ getBotGuildData: vi.fn() }));
vi.mock("./settings-bus", () => ({ publishSettingsChanged: vi.fn() }));
vi.mock("./mongodb", () => ({ connectToDatabase: vi.fn() }));
vi.mock("./guild-audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./guild-audit")>()),
  writeGuildAudit: vi.fn()
}));

import { fetchBotPostableTextChannels, fetchGuildRoles, fetchRoleMemberCounts } from "./discord";
import { checkGroup, type GuildAccess } from "./guild-access";
import { writeGuildAudit } from "./guild-audit";
import { GuildSettingsModel } from "./models/GuildSettings";
import { connectToDatabase } from "./mongodb";
import { applyQuickSetup, parseSetupBody, readSetUpFlags, readSetupState, setupLanguages, undoQuickSetup } from "./quick-setup";
import { getBotGuildData } from "./redis";
import { publishSettingsChanged } from "./settings-bus";
import { validateSettingsPatch } from "./settings-schema";

const G = "222222222222222222";
const USER = "111111111111111111";
const ROLE = "333333333333333333";
const OTHER_ROLE = "444444444444444444";
const LEGACY_ROLE = "555555555555555555";
const CHANNEL = "666666666666666666";
const NOW = new Date("2026-11-29T12:00:00.000Z");
const day = (n: number) => n * 24 * 60 * 60 * 1000;

type Doc = Record<string, unknown>;

/** The access of a server admin; `settings` is the stored document (null = never saved). */
function access(settings: Doc | null = null, overrides: Partial<GuildAccess> = {}): GuildAccess {
  return {
    guildId: G,
    guild: { id: G, name: "Test Lounge", icon: null },
    userId: USER,
    username: "Tester",
    avatar: null,
    isAdmin: true,
    roleIds: [],
    voiceChannelId: null,
    config: resolveConfig(settings),
    settings,
    ...overrides
  };
}

const ctx = {
  roleIds: new Set([ROLE, OTHER_ROLE]),
  postableChannelIds: new Set([CHANNEL]),
  languages: new Set(["auto", "en", "es"])
};
const body = (over: Doc = {}) => ({ preset: "community", djRoleId: ROLE, language: "auto", textChannel: "keep", ...over });
const input = (over: Doc = {}) => {
  const parsed = parseSetupBody(body(over), ctx);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.input;
};

const findOneAndUpdate = vi.spyOn(GuildSettingsModel, "findOneAndUpdate");

/** The write the model "saved": the stored document after the `$set`. */
function savedAfter(stored: Doc | null, update: { $set: Doc }): Doc {
  return { _id: "mongo-id", __v: 0, guildId: G, ...(stored ?? {}), ...update.$set };
}

/** Make `findOneAndUpdate(...).lean()` resolve to the stored document merged with the `$set`. */
function mockWrite(stored: Doc | null = null) {
  findOneAndUpdate.mockReset();
  findOneAndUpdate.mockImplementation(((_filter: unknown, update: { $set: Doc }) => ({
    lean: async () => savedAfter(stored, update)
  })) as never);
}

/** The `$set` of the single write. */
const writtenSet = (call = 0): Doc => (findOneAndUpdate.mock.calls[call][1] as { $set: Doc }).$set;

beforeEach(() => {
  vi.mocked(checkGroup).mockReset().mockReturnValue({ ok: true, reason: "admin", rule: "admin" } as never);
  vi.mocked(fetchGuildRoles).mockReset().mockResolvedValue([]);
  vi.mocked(fetchRoleMemberCounts).mockReset().mockResolvedValue(null);
  vi.mocked(fetchBotPostableTextChannels).mockReset().mockResolvedValue([]);
  vi.mocked(getBotGuildData).mockReset().mockResolvedValue(null);
  vi.mocked(publishSettingsChanged).mockReset().mockResolvedValue(undefined);
  vi.mocked(writeGuildAudit).mockReset().mockResolvedValue(undefined);
  mockWrite();
});

describe("parseSetupBody", () => {
  it("accepts a complete body", () => {
    expect(parseSetupBody(body(), ctx)).toEqual({
      ok: true,
      input: { preset: "community", djRoleId: ROLE, language: "auto", textChannel: "keep" }
    });
  });

  it("defaults a missing role to none and a missing channel to keep", () => {
    expect(parseSetupBody({ preset: "friends", language: "en" }, ctx)).toEqual({
      ok: true,
      input: { preset: "friends", djRoleId: null, language: "en", textChannel: "keep" }
    });
    expect(parseSetupBody(body({ djRoleId: null, textChannel: undefined }), ctx)).toMatchObject({
      ok: true,
      input: { djRoleId: null, textChannel: "keep" }
    });
  });

  it("rejects an unknown preset", () => {
    expect(parseSetupBody(body({ preset: "party" }), ctx)).toMatchObject({ ok: false });
    expect(parseSetupBody(body({ preset: undefined }), ctx)).toMatchObject({ ok: false });
  });

  it("rejects a role that is not one of the server's roles", () => {
    expect(parseSetupBody(body({ djRoleId: "777777777777777777" }), ctx)).toMatchObject({ ok: false });
    expect(parseSetupBody(body({ djRoleId: 12 }), ctx)).toMatchObject({ ok: false });
  });

  it("rejects a channel the bot cannot post in", () => {
    expect(parseSetupBody(body({ textChannel: "888888888888888888" }), ctx)).toMatchObject({ ok: false });
    expect(parseSetupBody(body({ textChannel: 5 }), ctx)).toMatchObject({ ok: false });
  });

  it("rejects a language that is not offered", () => {
    expect(parseSetupBody(body({ language: "klingon" }), ctx)).toMatchObject({ ok: false });
    expect(parseSetupBody(body({ language: undefined }), ctx)).toMatchObject({ ok: false });
  });

  it('accepts "keep", "any" and a postable channel', () => {
    expect(parseSetupBody(body({ textChannel: "keep" }), ctx)).toMatchObject({ ok: true, input: { textChannel: "keep" } });
    expect(parseSetupBody(body({ textChannel: "any" }), ctx)).toMatchObject({ ok: true, input: { textChannel: "any" } });
    expect(parseSetupBody(body({ textChannel: CHANNEL }), ctx)).toMatchObject({ ok: true, input: { textChannel: CHANNEL } });
  });

  it("rejects a body that is not an object", () => {
    for (const bad of [null, undefined, "friends", 3, ["friends"]]) {
      expect(parseSetupBody(bad, ctx)).toMatchObject({ ok: false });
    }
  });
});

describe("setupLanguages", () => {
  it('holds every language the settings screen offers, plus "auto"', () => {
    const languages = setupLanguages();
    expect(languages.has("auto")).toBe(true);
    expect(languages.has("pt_br")).toBe(true);
    expect(languages.has("klingon")).toBe(false);
  });

  it("also allows the value already stored, so that keeping it never fails", () => {
    expect(setupLanguages("pt-BR").has("pt-BR")).toBe(true);
  });
});

describe("applyQuickSetup", () => {
  it("writes everything in one findOneAndUpdate, publishes and audits", async () => {
    const result = await applyQuickSetup(access(), input(), NOW);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    const [filter, update, options] = findOneAndUpdate.mock.calls[0] as unknown as [Doc, { $set: Doc }, Doc];
    expect(filter).toEqual({ guildId: G });
    expect(options).toMatchObject({ new: true, upsert: true });
    expect(Object.keys(update)).toEqual(["$set"]);
    expect(update.$set).toEqual(
      expect.objectContaining({
        quickSetup: expect.objectContaining({ preset: "community", surface: "web", appliedBy: USER, appliedAt: NOW.toISOString() }),
        permissionConfig: expect.any(Object),
        djRoleId: ROLE,
        voteSkipPercentage: 50,
        maxQueueSize: 200,
        language: "auto"
      })
    );

    expect(result).toMatchObject({ ok: true, noop: false });
    expect(result.settings).toMatchObject({ guildId: G, djRoleId: ROLE });
    expect(result.settings).not.toHaveProperty("__v");

    expect(publishSettingsChanged).toHaveBeenCalledTimes(1);
    const [guildId, keys] = vi.mocked(publishSettingsChanged).mock.calls[0];
    expect(guildId).toBe(G);
    expect(keys).toEqual(expect.arrayContaining(["permissionConfig", "quickSetup", "maxQueueSize"]));

    expect(writeGuildAudit).toHaveBeenCalledTimes(1);
    const [auditAccess, action, summary] = vi.mocked(writeGuildAudit).mock.calls[0];
    expect(auditAccess.guildId).toBe(G);
    expect(action).toBe("quicksetup.apply");
    expect(summary).toMatch(/community/i);
  });

  it("never touches 24/7 or the fleet bindings", async () => {
    await applyQuickSetup(
      access({ guildId: G, stay247: { enabled: true }, fleet: { bindings: { "2": CHANNEL }, stay247: {} } }),
      input({ textChannel: "any" }),
      NOW
    );
    const set = writtenSet();
    expect(Object.keys(set).filter((key) => key === "stay247" || key.startsWith("fleet"))).toEqual([]);
    const snapshot = set.quickSetup as { previous: Doc; applied: Doc };
    expect(Object.keys({ ...snapshot.previous, ...snapshot.applied }).filter((key) => key === "stay247" || key.startsWith("fleet"))).toEqual([]);
  });

  it("is a no-op the second time: no write, no publish, no audit, the first snapshot stays", async () => {
    const first = await applyQuickSetup(access(), input(), NOW);
    expect(first).toMatchObject({ noop: false });
    const original = writtenSet().quickSetup as { previous: Doc };

    // A new request reads the document the first one wrote.
    const second = await applyQuickSetup(access(first.settings), input(), new Date(NOW.getTime() + 2_000));

    expect(second).toMatchObject({ ok: true, noop: true });
    expect(second.settings).toMatchObject({ djRoleId: ROLE });
    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(publishSettingsChanged).toHaveBeenCalledTimes(1);
    expect(writeGuildAudit).toHaveBeenCalledTimes(1);
    expect((first.settings.quickSetup as { previous: Doc }).previous).toEqual(original.previous);
  });

  it("keeps a legacy server's DJ role, and an undo returns it to the legacy state", async () => {
    const legacy = { guildId: G, djRoleId: LEGACY_ROLE, voteSkipPercentage: 50, permissionConfig: null };
    mockWrite(legacy);
    const applied = await applyQuickSetup(access(legacy), input({ preset: "djs", djRoleId: null }), NOW);

    const config = writtenSet().permissionConfig as { djRoles: string[] };
    expect(config.djRoles).toEqual([LEGACY_ROLE]);
    expect(writtenSet().djRoleId).toBe(LEGACY_ROLE);

    mockWrite(applied.settings);
    const undone = await undoQuickSetup(access(applied.settings), new Date(NOW.getTime() + day(1)));
    expect(undone).toEqual({ ok: true });
    expect(writtenSet()).toMatchObject({ permissionConfig: null, djRoleId: LEGACY_ROLE });
  });

  it("caps defaultVolume at the server's maxVolume", async () => {
    await applyQuickSetup(access({ guildId: G, maxVolume: 50 }), input({ preset: "friends", djRoleId: null }), NOW);
    expect(writtenSet().defaultVolume).toBe(50);
  });

  it("snapshots a key the stored document lacks as its default, never as null", async () => {
    // A stored document written before `allowedTextChannels` existed.
    await applyQuickSetup(access({ guildId: G }), input({ textChannel: CHANNEL }), NOW);
    const snapshot = writtenSet().quickSetup as { previous: Doc };
    expect(writtenSet().allowedTextChannels).toEqual([CHANNEL]);
    expect(snapshot.previous.allowedTextChannels).toEqual([]);
    expect(snapshot.previous.language).toBe("auto");
  });

  it("fails loudly when the write fails, without publishing or auditing", async () => {
    findOneAndUpdate.mockImplementation((() => ({ lean: async () => Promise.reject(new Error("db down")) })) as never);
    await expect(applyQuickSetup(access(), input(), NOW)).rejects.toThrow("db down");
    expect(publishSettingsChanged).not.toHaveBeenCalled();
    expect(writeGuildAudit).not.toHaveBeenCalled();
  });
});

describe("undoQuickSetup", () => {
  /** The server's document right after an apply on `stored`. */
  async function appliedOn(stored: Doc | null, at: Date) {
    mockWrite(stored);
    const result = await applyQuickSetup(access(stored), input(), at);
    findOneAndUpdate.mockClear();
    vi.mocked(publishSettingsChanged).mockClear();
    vi.mocked(writeGuildAudit).mockClear();
    return result.settings as Doc;
  }

  it("restores the snapshot in one write, publishes and audits", async () => {
    const before = { guildId: G, autoplay: true, maxQueueSize: 50 };
    const after = await appliedOn(before, NOW);
    mockWrite(after);

    const result = await undoQuickSetup(access(after), new Date(NOW.getTime() + day(2)));

    expect(result).toEqual({ ok: true });
    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    const [filter, update, options] = findOneAndUpdate.mock.calls[0] as unknown as [Doc, { $set: Doc }, Doc];
    expect(filter).toEqual({ guildId: G });
    expect(options).not.toHaveProperty("upsert", true);
    expect(update.$set).toMatchObject({ autoplay: true, maxQueueSize: 50, permissionConfig: null, djRoleId: null });
    expect((update.$set.quickSetup as { previous: unknown; preset: string }).previous).toBeNull();
    expect((update.$set.quickSetup as { preset: string }).preset).toBe("community");
    expect(publishSettingsChanged).toHaveBeenCalledWith(G, expect.arrayContaining(["permissionConfig", "quickSetup"]));
    expect(vi.mocked(writeGuildAudit).mock.calls[0][1]).toBe("quicksetup.undo");
  });

  it("refuses once the window has passed, without writing", async () => {
    const after = await appliedOn(null, NOW);
    const result = await undoQuickSetup(access(after), new Date(NOW.getTime() + UNDO_WINDOW_MS + 1_000));
    expect(result).toEqual({ ok: false, reason: "expired" });
    expect(findOneAndUpdate).not.toHaveBeenCalled();
    expect(publishSettingsChanged).not.toHaveBeenCalled();
    expect(writeGuildAudit).not.toHaveBeenCalled();
  });

  it("refuses when there is nothing to undo, also right after an undo", async () => {
    expect(await undoQuickSetup(access(), NOW)).toEqual({ ok: false, reason: "none" });

    const after = await appliedOn(null, NOW);
    mockWrite(after);
    const undone = await undoQuickSetup(access(after), new Date(NOW.getTime() + day(1)));
    expect(undone).toEqual({ ok: true });
    const afterUndo = savedAfter(after, { $set: writtenSet() });
    findOneAndUpdate.mockClear();

    expect(await undoQuickSetup(access(afterUndo), new Date(NOW.getTime() + day(1)))).toEqual({ ok: false, reason: "none" });
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe("readSetupState", () => {
  const roles = [
    { id: G, name: "@everyone", color: 0, position: 0, permissions: "0", managed: false },
    { id: OTHER_ROLE, name: "Mods", color: 255, position: 5, permissions: "0", managed: false },
    { id: ROLE, name: "DJ", color: 65280, position: 2, permissions: "0", managed: false },
    { id: "999999999999999999", name: "Some bot", color: 0, position: 9, permissions: "0", managed: true }
  ];

  it("is false for canApply when the settings group refuses the member", async () => {
    vi.mocked(checkGroup).mockReturnValue({ ok: false, reason: "needs_admin", rule: "settings" } as never);
    const state = await readSetupState(access(null, { isAdmin: false }), NOW);
    expect(state.canApply).toBe(false);
    expect(checkGroup).toHaveBeenCalledWith(expect.objectContaining({ guildId: G }), "settings");
  });

  it("is true for canApply when the settings group allows the member", async () => {
    expect((await readSetupState(access(), NOW)).canApply).toBe(true);
  });

  it("returns the defaults-merged document apply compares against (base) to members who can apply", async () => {
    // A stored document missing most keys: base fills them with the schema defaults, like applyQuickSetup's `current`.
    const state = await readSetupState(access({ guildId: G, language: "es", maxSongDuration: 900 }), NOW);
    expect(state.base).toMatchObject({
      guildId: G,
      language: "es",
      maxSongDuration: 900,
      autoplay: false,
      preventDuplicates: false,
      maxQueueSize: DEFAULT_MAX_QUEUE_SIZE,
      defaultVolume: 80,
      maxVolume: 100,
      autoLeaveEmpty: true,
      autoLeaveTimeout: 300,
      allowedTextChannels: [],
      permissionConfig: null,
      quickSetup: null
    });
    expect(state.base).not.toHaveProperty("_id");
    expect(state.base).not.toHaveProperty("__v");

    // A preview built on base agrees with the server: re-applying what is stored is a no-op on both.
    mockWrite();
    const applied = await applyQuickSetup(access(), input(), NOW);
    const again = await readSetupState(access(applied.settings), NOW);
    expect(buildApply(again.base!, input(), { surface: "web", userId: USER, now: NOW })).toEqual({ noop: true });
    expect((await applyQuickSetup(access(applied.settings), input(), NOW)).noop).toBe(true);
  });

  it("never returns the settings document (base) to members who cannot apply", async () => {
    vi.mocked(checkGroup).mockReturnValue({ ok: false, reason: "needs_admin", rule: "settings" } as never);
    const state = await readSetupState(access({ guildId: G, language: "es" }, { isAdmin: false }), NOW);
    expect(state.base).toBeNull();
  });

  it("gives members who cannot apply no channels or roles, and makes no Discord lookup for them", async () => {
    vi.mocked(checkGroup).mockReturnValue({ ok: false, reason: "needs_admin", rule: "settings" } as never);
    vi.mocked(fetchGuildRoles).mockResolvedValue(roles);
    vi.mocked(fetchRoleMemberCounts).mockResolvedValue({ [OTHER_ROLE]: 4, [ROLE]: 2 });
    vi.mocked(fetchBotPostableTextChannels).mockResolvedValue([{ id: CHANNEL, name: "staff-only", parentName: "Staff" }]);

    const state = await readSetupState(access({ guildId: G, djRoleId: ROLE }, { isAdmin: false }), NOW);

    expect(state.canApply).toBe(false);
    expect(state.roles).toEqual([]);
    expect(state.textChannels).toEqual([]);
    expect(state.countsAvailable).toBe(false);
    expect(state.liveDjRole).toBe(false);
    expect(fetchGuildRoles).not.toHaveBeenCalled();
    expect(fetchRoleMemberCounts).not.toHaveBeenCalled();
    expect(fetchBotPostableTextChannels).not.toHaveBeenCalled();
  });

  it("lists assignable roles by position with their member counts", async () => {
    vi.mocked(fetchGuildRoles).mockResolvedValue(roles);
    vi.mocked(fetchRoleMemberCounts).mockResolvedValue({ [G]: 80, [OTHER_ROLE]: 4, [ROLE]: 0 });
    const state = await readSetupState(access(), NOW);
    expect(state.roles).toEqual([
      { id: OTHER_ROLE, name: "Mods", color: 255, count: 4 },
      { id: ROLE, name: "DJ", color: 65280, count: 0 }
    ]);
    expect(state.countsAvailable).toBe(true);
  });

  it("reports a role missing from the counts as unknown, never zero", async () => {
    vi.mocked(fetchGuildRoles).mockResolvedValue(roles);
    vi.mocked(fetchRoleMemberCounts).mockResolvedValue({ [OTHER_ROLE]: 4 });
    const state = await readSetupState(access(), NOW);
    expect(state.roles.find((r) => r.id === ROLE)?.count).toBeNull();
    expect(state.roles.find((r) => r.id === OTHER_ROLE)?.count).toBe(4);
    expect(state.countsAvailable).toBe(true);
  });

  it("reports every count as unknown when Discord cannot say", async () => {
    vi.mocked(fetchGuildRoles).mockResolvedValue(roles);
    vi.mocked(fetchRoleMemberCounts).mockResolvedValue(null);
    const state = await readSetupState(access(), NOW);
    expect(state.roles.every((r) => r.count === null)).toBe(true);
    expect(state.countsAvailable).toBe(false);
  });

  it("still answers when the roles or the channels cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(fetchGuildRoles).mockRejectedValue(new Error("Rate limited by Discord"));
    vi.mocked(fetchBotPostableTextChannels).mockResolvedValue([]);
    const state = await readSetupState(access(), NOW);
    expect(state.roles).toEqual([]);
    expect(state.textChannels).toEqual([]);
    warn.mockRestore();
  });

  it("passes the bot-postable channels through", async () => {
    vi.mocked(fetchBotPostableTextChannels).mockResolvedValue([{ id: CHANNEL, name: "music", parentName: "Chat" }]);
    expect((await readSetupState(access(), NOW)).textChannels).toEqual([{ id: CHANNEL, name: "music", parentName: "Chat" }]);
  });

  it("recommends Community only for a big server that already has a DJ role", async () => {
    vi.mocked(getBotGuildData).mockResolvedValue({ id: G, name: "x", icon: null, memberCount: 120, ownerId: USER, joinedAt: 0 });
    vi.mocked(fetchGuildRoles).mockResolvedValue([...roles, { id: LEGACY_ROLE, name: "Old DJ", color: 0, position: 1, permissions: "0", managed: false }]);
    const withDj = await readSetupState(access({ guildId: G, djRoleId: LEGACY_ROLE }), NOW);
    expect(withDj).toMatchObject({ recommendedPreset: "community", memberCount: 120, liveDjRole: true });
    expect((await readSetupState(access(), NOW)).recommendedPreset).toBe("friends");
  });

  it("recommends Friends on a 50-member server whose DJ role was deleted, or has nobody", async () => {
    vi.mocked(getBotGuildData).mockResolvedValue({ id: G, name: "x", icon: null, memberCount: 50, ownerId: USER, joinedAt: 0 });
    vi.mocked(fetchGuildRoles).mockResolvedValue(roles);

    const deleted = await readSetupState(access({ guildId: G, djRoleId: LEGACY_ROLE }), NOW);
    expect(deleted).toMatchObject({ recommendedPreset: "friends", liveDjRole: false });

    vi.mocked(fetchRoleMemberCounts).mockResolvedValue({ [ROLE]: 0, [OTHER_ROLE]: 4 });
    const empty = await readSetupState(access({ guildId: G, djRoleId: ROLE }), NOW);
    expect(empty).toMatchObject({ recommendedPreset: "friends", liveDjRole: false });

    vi.mocked(fetchRoleMemberCounts).mockResolvedValue({ [ROLE]: 3 });
    const live = await readSetupState(access({ guildId: G, djRoleId: ROLE }), NOW);
    expect(live).toMatchObject({ recommendedPreset: "community", liveDjRole: true });

    // A managed role (hidden from the picker) still exists, so it still counts.
    vi.mocked(fetchRoleMemberCounts).mockResolvedValue(null);
    const managed = await readSetupState(access({ guildId: G, djRoleId: "999999999999999999" }), NOW);
    expect(managed).toMatchObject({ recommendedPreset: "community", liveDjRole: true });
  });

  it("recommends Friends and reports no member count when the count is unknown", async () => {
    const state = await readSetupState(access({ guildId: G, djRoleId: LEGACY_ROLE }), NOW);
    expect(state.memberCount).toBeNull();
    expect(state.recommendedPreset).toBe("friends");
  });

  it("describes the current values with the schema defaults filled in", async () => {
    const fresh = await readSetupState(access(), NOW);
    expect(fresh.current).toEqual({ language: "auto", djRoles: [], allowedTextChannels: [] });
    expect(fresh.setUp).toBe(false);
    expect(fresh.quickSetup).toBeNull();

    const saved = await readSetupState(
      access({ guildId: G, language: "es", djRoleId: LEGACY_ROLE, allowedTextChannels: [CHANNEL] }),
      NOW
    );
    expect(saved.current).toEqual({ language: "es", djRoles: [LEGACY_ROLE], allowedTextChannels: [CHANNEL] });
    // Any non-default setting (here a language, a legacy DJ role and a channel list) means set up.
    expect(saved.setUp).toBe(true);
  });

  it("shows the last setup without its snapshot, with the undo deadline", async () => {
    mockWrite();
    const applied = await applyQuickSetup(access(), input(), NOW);
    const state = await readSetupState(access(applied.settings), new Date(NOW.getTime() + day(1)));

    expect(state.setUp).toBe(true);
    expect(state.quickSetup).toEqual({
      preset: "community",
      surface: "web",
      appliedAt: NOW.toISOString(),
      appliedBy: USER,
      undoUntil: new Date(NOW.getTime() + UNDO_WINDOW_MS).toISOString(),
      editedSince: false,
      undone: false
    });
    expect(state.quickSetup).not.toHaveProperty("previous");
    expect(state.quickSetup).not.toHaveProperty("applied");
  });

  it("flags edits made after the setup", async () => {
    mockWrite();
    const applied = await applyQuickSetup(access(), input(), NOW);
    const edited = { ...applied.settings, autoplay: true };
    const state = await readSetupState(access(edited), new Date(NOW.getTime() + day(1)));
    expect(state.quickSetup?.editedSince).toBe(true);
  });

  it("offers no undo deadline once the window passed or after an undo", async () => {
    mockWrite();
    const applied = await applyQuickSetup(access(), input(), NOW);

    const expired = await readSetupState(access(applied.settings), new Date(NOW.getTime() + UNDO_WINDOW_MS + 1_000));
    expect(expired.quickSetup).toMatchObject({ preset: "community", undoUntil: null, editedSince: false, undone: false });

    mockWrite(applied.settings);
    await undoQuickSetup(access(applied.settings), new Date(NOW.getTime() + day(1)));
    const afterUndo = savedAfter(applied.settings, { $set: writtenSet() });
    const state = await readSetupState(access(afterUndo), new Date(NOW.getTime() + day(1)));
    expect(state.quickSetup).toMatchObject({ undoUntil: null, undone: true });
  });

  it("ignores a malformed stored quickSetup", async () => {
    const state = await readSetupState(access({ guildId: G, quickSetup: "oops" }), NOW);
    expect(state.quickSetup).toBeNull();
  });
});

describe("quickSetup is read-only for the settings PATCH", () => {
  it("refuses it in strict mode and ignores it in lenient mode", () => {
    const strict = validateSettingsPatch({ quickSetup: { preset: "friends" } }, { guildId: G }, { strict: true });
    expect(strict.ok).toBe(false);
    expect(strict.errors.quickSetup).toBe("This setting cannot be changed here");

    const lenient = validateSettingsPatch({ quickSetup: null, autoplay: true }, { guildId: G }, { strict: false });
    expect(lenient.ok).toBe(true);
    expect(lenient.updates).toEqual({ autoplay: true });
    expect(lenient.ignored).toContain("quickSetup");
  });
});

describe("readSetUpFlags (the servers list \"Set up\" badge)", () => {
  const A = "700000000000000001";
  const B = "700000000000000002";
  const C = "700000000000000003";
  const find = vi.spyOn(GuildSettingsModel, "find");
  const stored = (docs: Doc[]) => find.mockReset().mockReturnValue({ lean: async () => docs } as never);

  beforeEach(() => {
    vi.mocked(connectToDatabase).mockReset().mockResolvedValue({} as never);
  });

  it("reads every server in one query and judges each with isSetUp over the schema defaults", async () => {
    stored([
      { guildId: A, quickSetup: { preset: "friends", surface: "web", appliedAt: NOW.toISOString(), appliedBy: USER } },
      { guildId: B, defaultVolume: 80, maxQueueSize: 100, language: "auto", allowedTextChannels: [] }
    ]);
    const flags = await readSetUpFlags([A, B, C]);
    expect(find).toHaveBeenCalledTimes(1);
    expect((find.mock.calls[0] as unknown[])[0]).toEqual({ guildId: { $in: [A, B, C] } });
    expect(flags.get(A)).toBe(true);
    // Only defaults: not set up.
    expect(flags.get(B)).toBe(false);
    // No stored document: not set up.
    expect(flags.get(C)).toBe(false);
  });

  it("counts saved permission rules or a preset setting off its default as set up", async () => {
    stored([
      { guildId: A, permissionConfig: resolveConfig(null) },
      { guildId: B, maxQueueSize: 250 }
    ]);
    const flags = await readSetUpFlags([A, B]);
    expect(flags.get(A)).toBe(true);
    expect(flags.get(B)).toBe(true);
  });

  it("counts any other non-default setting as set up: a language, a legacy DJ role, a channel list", async () => {
    stored([
      { guildId: A, language: "fr" },
      { guildId: B, djRoleId: LEGACY_ROLE },
      { guildId: C, allowedVoiceChannels: [CHANNEL] }
    ]);
    const flags = await readSetUpFlags([A, B, C]);
    expect([flags.get(A), flags.get(B), flags.get(C)]).toEqual([true, true, true]);
  });

  it("does not query for an empty list", async () => {
    stored([]);
    expect((await readSetUpFlags([])).size).toBe(0);
    expect(find).not.toHaveBeenCalled();
  });

  it("returns no flags (so no badges) when the database fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(connectToDatabase).mockRejectedValue(new Error("down"));
    stored([]);
    expect((await readSetUpFlags([A])).size).toBe(0);
    find.mockReset().mockReturnValue({ lean: async () => Promise.reject(new Error("timeout")) } as never);
    vi.mocked(connectToDatabase).mockResolvedValue({} as never);
    expect((await readSetUpFlags([A])).size).toBe(0);
    warn.mockRestore();
  });
});
