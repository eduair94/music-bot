import { describe, expect, it } from "vitest";
import { GROUPS, parsePermissionConfig, resolveConfig } from "../../shared/permissions";
import {
  PRESET_IDS,
  PRESET_SETTINGS,
  UNDO_WINDOW_MS,
  buildApply,
  buildUndo,
  describePreset,
  diffForSummary,
  hasDjRole,
  hasLiveDjRole,
  isSetUp,
  recommendPreset,
  setupWarnings,
  type QuickSetupInput,
  type SettingsLike
} from "../../shared/quickSetup";
import { DEFAULT_MAX_QUEUE_SIZE } from "../../shared/queueLimits";

const ROLE = "111111111111111111";
const OLD_ROLE = "222222222222222222";
const DENIED = "333333333333333333";
const PINNED = "444444444444444444";
const LEGACY_ROLE = "555555555555555555";
const CHANNEL = "666666666666666666";

const NOW = new Date("2026-11-29T12:00:00.000Z");
const day = (n: number) => n * 24 * 60 * 60 * 1000;

const input = (over: Partial<QuickSetupInput> = {}): QuickSetupInput => ({
  preset: "community",
  djRoleId: ROLE,
  language: "auto",
  textChannel: "keep",
  ...over
});

const meta = { surface: "web" as const, userId: "999999999999999999", now: NOW };

/** Run an apply and fail the test when it is a no-op. */
function apply(current: SettingsLike, over: Partial<QuickSetupInput> = {}) {
  const result = buildApply(current, input(over), meta);
  if (result.noop) throw new Error("expected a real apply, got a no-op");
  return result;
}

/** What the database holds after the `$set`. */
const merged = (current: SettingsLike, set: Record<string, unknown>): SettingsLike => ({ ...current, ...set });

describe("preset definitions", () => {
  it("lists the three presets with the spec's numbers", () => {
    expect(PRESET_IDS).toEqual(["friends", "community", "djs"]);
    expect(PRESET_SETTINGS.friends).toEqual({
      autoplay: true,
      preventDuplicates: false,
      maxQueueSize: DEFAULT_MAX_QUEUE_SIZE,
      maxSongDuration: 0,
      defaultVolume: 80,
      autoLeaveEmpty: true,
      autoLeaveTimeout: 300
    });
    expect(PRESET_SETTINGS.community).toMatchObject({ autoplay: false, preventDuplicates: true, maxQueueSize: 200, maxSongDuration: 600, defaultVolume: 70 });
    expect(PRESET_SETTINGS.djs).toMatchObject({ autoplay: false, preventDuplicates: true, maxQueueSize: DEFAULT_MAX_QUEUE_SIZE, maxSongDuration: 0, defaultVolume: 70 });
  });

  it("every preset yields a configuration that passes the strict validator", () => {
    for (const preset of PRESET_IDS) {
      const { set } = apply({}, { preset });
      expect(parsePermissionConfig(set.permissionConfig).ok, preset).toBe(true);
    }
  });

  it("friends opens every group, community and djs gate by role", () => {
    const friends = apply({}, { preset: "friends", djRoleId: null }).config;
    for (const group of GROUPS) {
      if (group !== "settings") expect(friends.groups[group].mode, group).toBe("everyone");
    }
    expect(friends.options).toEqual({ requesterCanSkipOwn: true, aloneIsDj: true, voteSkip: { enabled: false, percentage: 50 } });

    const community = apply({}, { preset: "community" }).config;
    for (const group of ["play", "playback", "lyrics_view"] as const) expect(community.groups[group].mode, group).toBe("everyone");
    for (const group of ["skip", "queue", "volume", "effects", "loop_autoplay", "stop_leave"] as const) {
      expect(community.groups[group].mode, group).toBe("dj");
    }
    expect(community.options).toEqual({ requesterCanSkipOwn: true, aloneIsDj: true, voteSkip: { enabled: true, percentage: 50 } });

    const djs = apply({}, { preset: "djs" }).config;
    for (const group of GROUPS) {
      if (group === "settings") continue;
      expect(djs.groups[group].mode, group).toBe(group === "lyrics_view" ? "everyone" : "dj");
    }
    expect(djs.options).toEqual({ requesterCanSkipOwn: false, aloneIsDj: true, voteSkip: { enabled: false, percentage: 50 } });
  });
});

describe("recommendPreset", () => {
  it("recommends community only above 30 members and with a DJ role", () => {
    expect(recommendPreset(30, true)).toBe("friends");
    expect(recommendPreset(31, true)).toBe("community");
    expect(recommendPreset(500, false)).toBe("friends");
  });
});

describe("hasDjRole", () => {
  it("sees a saved DJ role and the legacy single role", () => {
    expect(hasDjRole({})).toBe(false);
    expect(hasDjRole({ djRoleId: LEGACY_ROLE })).toBe(true);
    expect(hasDjRole({ permissionConfig: { djRoles: [OLD_ROLE] } })).toBe(true);
  });
});

describe("hasLiveDjRole", () => {
  const roles = (...ids: string[]) => new Set(ids);

  it("is false when the DJ role was deleted from the server", () => {
    expect(hasLiveDjRole({ djRoleId: LEGACY_ROLE }, { roleIds: roles(ROLE), counts: null })).toBe(false);
    expect(hasLiveDjRole({ permissionConfig: { djRoles: [OLD_ROLE] } }, { roleIds: roles(), counts: { [OLD_ROLE]: 5 } })).toBe(false);
  });

  it("is false when nobody has the DJ role", () => {
    expect(hasLiveDjRole({ djRoleId: LEGACY_ROLE }, { roleIds: roles(LEGACY_ROLE), counts: { [LEGACY_ROLE]: 0 } })).toBe(false);
  });

  it("is true when the role exists and member counts are unknown (null, or the role missing from them)", () => {
    expect(hasLiveDjRole({ djRoleId: LEGACY_ROLE }, { roleIds: roles(LEGACY_ROLE), counts: null })).toBe(true);
    expect(hasLiveDjRole({ djRoleId: LEGACY_ROLE }, { roleIds: roles(LEGACY_ROLE), counts: { [ROLE]: 3 } })).toBe(true);
  });

  it("is true when the role exists and someone has it", () => {
    expect(hasLiveDjRole({ permissionConfig: { djRoles: [OLD_ROLE] } }, { roleIds: roles(OLD_ROLE), counts: { [OLD_ROLE]: 2 } })).toBe(true);
  });

  it("is true when any one of several DJ roles is live, and false without DJ roles", () => {
    const current = { permissionConfig: { djRoles: [OLD_ROLE, ROLE] } };
    expect(hasLiveDjRole(current, { roleIds: roles(ROLE), counts: { [OLD_ROLE]: 9, [ROLE]: 1 } })).toBe(true);
    expect(hasLiveDjRole(current, { roleIds: roles(OLD_ROLE, ROLE), counts: { [OLD_ROLE]: 0, [ROLE]: 0 } })).toBe(false);
    expect(hasLiveDjRole({}, { roleIds: roles(ROLE), counts: null })).toBe(false);
  });

  it("accepts a role map (the bot's guild.roles.cache) as well as a set", () => {
    expect(hasLiveDjRole({ djRoleId: LEGACY_ROLE }, { roleIds: new Map([[LEGACY_ROLE, {}]]), counts: null })).toBe(true);
  });

  it("makes a 50-member server with a deleted DJ role get Friends", () => {
    expect(recommendPreset(50, hasLiveDjRole({ djRoleId: LEGACY_ROLE }, { roleIds: roles(), counts: null }))).toBe("friends");
    expect(recommendPreset(50, hasLiveDjRole({ djRoleId: LEGACY_ROLE }, { roleIds: roles(LEGACY_ROLE), counts: null }))).toBe("community");
  });
});

describe("buildApply", () => {
  it("writes a community preset onto a server with defaults", () => {
    const { set, config, changed } = apply({});
    const saved = set.permissionConfig as typeof config;

    expect(saved.groups.skip.mode).toBe("dj");
    expect(saved.groups.play.mode).toBe("everyone");
    expect(saved.groups.settings.mode).toBe("admins");
    expect(saved.djRoles).toEqual([ROLE]);
    expect(set.djRoleId).toBe(ROLE);
    expect(set.voteSkipPercentage).toBe(50);
    expect(set.maxQueueSize).toBe(200);
    expect(set.maxSongDuration).toBe(600);
    expect(set.language).toBe("auto");
    expect("allowedTextChannels" in set).toBe(false);
    expect((set.quickSetup as any).previous.permissionConfig).toBeNull();
    expect(parsePermissionConfig(saved).ok).toBe(true);
    expect(config).toEqual(saved);
    expect(changed).toContain("permissionConfig");
    expect(changed).toContain("maxQueueSize");
    expect(changed).not.toContain("quickSetup");
  });

  it("records who applied what, when and from where", () => {
    const { set } = apply({});
    const record = set.quickSetup as any;
    expect(record.preset).toBe("community");
    expect(record.surface).toBe("web");
    expect(record.appliedBy).toBe(meta.userId);
    expect(record.appliedAt).toBe("2026-11-29T12:00:00.000Z");
    const { quickSetup, ...written } = set;
    expect(record.applied).toEqual(written);
    expect(Object.keys(record.previous).sort()).toEqual(Object.keys(written).sort());
  });

  it("snapshots the previous value of every key it writes", () => {
    const current = { autoplay: true, maxQueueSize: 40, defaultVolume: 65, djRoleId: LEGACY_ROLE, voteSkipPercentage: 70, language: "es" };
    const { set } = apply(current, { language: "auto" });
    const previous = (set.quickSetup as any).previous;
    expect(previous).toMatchObject({ autoplay: true, maxQueueSize: 40, defaultVolume: 65, djRoleId: LEGACY_ROLE, voteSkipPercentage: 70, language: "es" });
    expect(previous.permissionConfig).toBeNull();
  });

  it("merges into the current configuration instead of rebuilding it", () => {
    const current = {
      permissionConfig: {
        djRoles: [OLD_ROLE],
        groups: {
          ...resolveConfig({}).groups,
          settings: { mode: "dj", allowRoles: [], denyRoles: [], allowUsers: [], denyUsers: [] },
          play: { mode: "everyone", allowRoles: [], denyRoles: [DENIED], allowUsers: [], denyUsers: [] }
        },
        options: { requesterCanSkipOwn: true, aloneIsDj: true, voteSkip: { enabled: true, percentage: 50 } },
        instanceChannels: { "2": [PINNED] }
      }
    };
    const { config } = apply(current, { preset: "friends", djRoleId: null });
    expect(config.djRoles).toEqual([OLD_ROLE]);
    expect(config.groups.settings.mode).toBe("dj");
    expect(config.groups.play.denyRoles).toEqual([DENIED]);
    expect(config.instanceChannels).toEqual({ "2": [PINNED] });
  });

  it("appends the chosen role without removing existing ones, and keeps djRoleId in step", () => {
    const current = { permissionConfig: { djRoles: [OLD_ROLE] } };
    const result = apply(current);
    expect(result.config.djRoles).toEqual([OLD_ROLE, ROLE]);
    expect(result.set.djRoleId).toBe(OLD_ROLE);

    const again = apply({ permissionConfig: { djRoles: [OLD_ROLE, ROLE] } });
    expect(again.config.djRoles).toEqual([OLD_ROLE, ROLE]);
  });

  it("skips the append at the 25 DJ role cap so the output still validates", () => {
    const full = Array.from({ length: 25 }, (_, i) => (700_000_000_000_000_000n + BigInt(i)).toString());
    const result = apply({ permissionConfig: { djRoles: full } });
    expect(result.config.djRoles).toEqual(full);
    expect(result.config.djRoles).not.toContain(ROLE);
    expect(parsePermissionConfig(result.set.permissionConfig).ok).toBe(true);
    expect(result.set.djRoleId).toBe(full[0]);

    // One below the cap still appends.
    const almost = apply({ permissionConfig: { djRoles: full.slice(0, 24) } });
    expect(almost.config.djRoles).toEqual([...full.slice(0, 24), ROLE]);
    expect(parsePermissionConfig(almost.set.permissionConfig).ok).toBe(true);
  });

  it("does not mutate the current document", () => {
    const current = { permissionConfig: { djRoles: [OLD_ROLE] }, autoplay: false };
    const before = JSON.stringify(current);
    const { set } = apply(current);
    (set.permissionConfig as any).djRoles.push("1");
    expect(JSON.stringify(current)).toBe(before);
  });

  it("keeps the legacy DJ role through a quick setup and an undo", () => {
    const current = { djRoleId: LEGACY_ROLE, permissionConfig: null };
    const { set } = apply(current, { preset: "djs", djRoleId: null });
    expect((set.permissionConfig as any).djRoles).toEqual([LEGACY_ROLE]);
    expect(set.djRoleId).toBe(LEGACY_ROLE);

    const undo = buildUndo(merged(current, set), NOW);
    if (!undo.ok) throw new Error("undo should be available");
    expect(undo.set.permissionConfig).toBeNull();
    expect(undo.set.djRoleId).toBe(LEGACY_ROLE);
  });

  it("is a no-op the second time, so the first snapshot survives a double click", () => {
    const first = apply({});
    const after = merged({}, first.set);
    expect(buildApply(after, input(), meta)).toEqual({ noop: true });
    expect(buildApply(after, input(), { ...meta, now: new Date(NOW.getTime() + 5000) })).toEqual({ noop: true });
    // A different choice is still a real apply, and snapshots the state it replaces.
    const other = buildApply(after, input({ preset: "friends", djRoleId: null }), meta);
    expect(other.noop).toBe(false);
  });

  it("stays a no-op when the stored config lost its empty objects (Mongoose toObject minimize)", () => {
    const after = merged({}, apply({}).set) as any;

    // permissionConfig is Mixed, so a stored copy has no `instanceChannels: {}`.
    const minimized = structuredClone(after);
    delete minimized.permissionConfig.instanceChannels;
    expect(buildApply(minimized, input(), meta)).toEqual({ noop: true });

    // The snapshot inside quickSetup is minimized the same way.
    delete minimized.quickSetup.applied.permissionConfig.instanceChannels;
    expect(buildApply(minimized, input(), meta)).toEqual({ noop: true });

    const undo = buildUndo(minimized, NOW);
    if (!undo.ok) throw new Error("undo should be available");
    expect(undo.editedSince).toBe(false);
    // ...and the snapshot still holds the pre-setup state, not the preset.
    expect(undo.set.permissionConfig).toBeNull();
  });

  it("clamps the default volume to the server's maximum volume", () => {
    expect(apply({ maxVolume: 50 }).set.defaultVolume).toBe(50);
    expect(apply({ maxVolume: 100 }).set.defaultVolume).toBe(70);
    expect(apply({}, { preset: "friends", djRoleId: null }).set.defaultVolume).toBe(80);
    expect(apply({ maxVolume: 60 }, { preset: "friends", djRoleId: null }).set.defaultVolume).toBe(60);
  });

  it("handles the text channel choice", () => {
    expect(apply({}, { textChannel: "any" }).set.allowedTextChannels).toEqual([]);
    expect(apply({}, { textChannel: CHANNEL }).set.allowedTextChannels).toEqual([CHANNEL]);
    expect("allowedTextChannels" in apply({ allowedTextChannels: [CHANNEL] }, { textChannel: "keep" }).set).toBe(false);
  });

  it("passes the language through as given", () => {
    expect(apply({}, { language: "pt-BR" }).set.language).toBe("pt-BR");
  });

  it("never writes stay247, fleet or other keys outside the contract", () => {
    const { set } = apply({ stay247: { enabled: true }, fleet: { x: 1 } });
    expect(Object.keys(set).sort()).toEqual(
      [
        "autoLeaveEmpty",
        "autoLeaveTimeout",
        "autoplay",
        "defaultVolume",
        "djRoleId",
        "language",
        "maxQueueSize",
        "maxSongDuration",
        "permissionConfig",
        "preventDuplicates",
        "quickSetup",
        "voteSkipPercentage"
      ].sort()
    );
  });
});

describe("buildUndo", () => {
  it("restores the snapshot and clears it", () => {
    const current = { autoplay: false, maxQueueSize: 40, djRoleId: null, permissionConfig: null, language: "auto" };
    const { set } = apply(current);
    const undo = buildUndo(merged(current, set), new Date(NOW.getTime() + day(1)));
    if (!undo.ok) throw new Error("undo should be available");
    expect(undo.set.autoplay).toBe(false);
    expect(undo.set.maxQueueSize).toBe(40);
    expect(undo.set.permissionConfig).toBeNull();
    expect(undo.editedSince).toBe(false);
    expect((undo.set.quickSetup as any).previous).toBeNull();
    expect((undo.set.quickSetup as any).preset).toBe("community");

    // After the undo is stored there is nothing left to undo.
    expect(buildUndo(merged(merged(current, set), undo.set), NOW)).toEqual({ ok: false, reason: "none" });
  });

  it("refuses after the 7 day window and accepts inside it", () => {
    const { set } = apply({});
    const stored = merged({}, set);
    expect(UNDO_WINDOW_MS).toBe(604_800_000);
    expect(buildUndo(stored, new Date(NOW.getTime() + day(8)))).toEqual({ ok: false, reason: "expired" });
    expect(buildUndo(stored, new Date(NOW.getTime() + UNDO_WINDOW_MS)).ok).toBe(true);
    expect(buildUndo(stored, new Date(NOW.getTime() + UNDO_WINDOW_MS + 1))).toEqual({ ok: false, reason: "expired" });
  });

  it("reports none without a snapshot", () => {
    expect(buildUndo({}, NOW)).toEqual({ ok: false, reason: "none" });
    expect(buildUndo({ quickSetup: null }, NOW)).toEqual({ ok: false, reason: "none" });
    expect(buildUndo({ quickSetup: { appliedAt: NOW.toISOString(), previous: null } }, NOW)).toEqual({ ok: false, reason: "none" });
  });

  it("flags settings edited after the apply, but still undoes", () => {
    const { set } = apply({});
    const stored = merged({}, set);
    expect((buildUndo(stored, NOW) as any).editedSince).toBe(false);

    const edited = buildUndo({ ...stored, maxQueueSize: 123 }, NOW);
    expect(edited.ok).toBe(true);
    if (edited.ok) expect(edited.editedSince).toBe(true);

    const editedConfig = structuredClone(stored) as any;
    editedConfig.permissionConfig.groups.volume.mode = "everyone";
    const editedPerms = buildUndo(editedConfig, NOW);
    if (editedPerms.ok) expect(editedPerms.editedSince).toBe(true);
    else throw new Error("undo should be available");
  });
});

describe("isSetUp", () => {
  it("is false for untouched servers and true once anything was configured", () => {
    expect(isSetUp({})).toBe(false);
    expect(isSetUp({ autoplay: false, maxQueueSize: 100, defaultVolume: 80, autoLeaveEmpty: true, autoLeaveTimeout: 300, permissionConfig: null, quickSetup: null })).toBe(false);
    expect(isSetUp({ autoplay: true, preventDuplicates: true })).toBe(true);
    expect(isSetUp({ maxQueueSize: 50 })).toBe(true);
    expect(isSetUp({ quickSetup: { appliedAt: "x" } })).toBe(true);
    expect(isSetUp({ permissionConfig: { djRoles: [OLD_ROLE] } })).toBe(true);
  });

  it("counts any other non-default setting: a legacy DJ or admin role, a language, allowed channel lists", () => {
    const untouched = { djRoleId: null, adminRoleId: null, language: "auto", allowedTextChannels: [], allowedVoiceChannels: [] };
    expect(isSetUp(untouched)).toBe(false);
    expect(isSetUp({ ...untouched, language: "" })).toBe(false);
    expect(isSetUp({ ...untouched, djRoleId: LEGACY_ROLE })).toBe(true);
    expect(isSetUp({ ...untouched, adminRoleId: ROLE })).toBe(true);
    expect(isSetUp({ ...untouched, language: "es" })).toBe(true);
    expect(isSetUp({ ...untouched, allowedTextChannels: [CHANNEL] })).toBe(true);
    expect(isSetUp({ ...untouched, allowedVoiceChannels: [CHANNEL] })).toBe(true);
  });
});

describe("describePreset", () => {
  it("summarises each preset in plain keys", () => {
    const community = describePreset("community");
    expect(community).toContain("skip.vote");
    expect(community).toContain("control.dj");
    expect(community).toContain("play.everyone");
    expect(community).toContain("duplicates.blocked");
    expect(community).toContain("songLimit.10min");
    expect(community).toContain("autoplay.off");

    const friends = describePreset("friends");
    expect(friends).toEqual(expect.arrayContaining(["play.everyone", "skip.everyone", "control.everyone", "autoplay.on"]));
    expect(friends).not.toContain("control.dj");

    const djs = describePreset("djs");
    expect(djs).toEqual(expect.arrayContaining(["play.dj", "skip.dj", "control.dj", "autoplay.off", "duplicates.blocked"]));
    expect(djs).not.toContain("skip.vote");
    expect(djs).not.toContain("requesterOwn");
  });
});

describe("setupWarnings", () => {
  it("warns about a DJ preset nobody can control", () => {
    expect(setupWarnings(input({ djRoleId: null }), { currentHasDjRole: false, chosenRoleCount: null })).toEqual(["no_dj_role"]);
    expect(setupWarnings(input({ djRoleId: null, preset: "friends" }), { currentHasDjRole: false, chosenRoleCount: null })).toEqual([]);
    expect(setupWarnings(input({ djRoleId: null }), { currentHasDjRole: true, chosenRoleCount: null })).toEqual([]);
  });

  it("flags a chosen role with nobody in it, or with an unknown count", () => {
    expect(setupWarnings(input(), { currentHasDjRole: false, chosenRoleCount: 0 })).toContain("empty_role");
    expect(setupWarnings(input(), { currentHasDjRole: false, chosenRoleCount: null })).toEqual(["role_count_unknown"]);
    expect(setupWarnings(input(), { currentHasDjRole: false, chosenRoleCount: 4 })).toEqual([]);
  });
});

describe("diffForSummary", () => {
  it("lists changed plain settings only", () => {
    const current = { autoplay: false, maxQueueSize: 200, defaultVolume: 50, language: "auto", djRoleId: null, voteSkipPercentage: 70, permissionConfig: null };
    const { set } = apply(current, { language: "auto" });
    const diff = diffForSummary(current, set);
    const keys = diff.map((d) => d.key);
    expect(keys).toContain("defaultVolume");
    expect(keys).toContain("maxSongDuration");
    expect(keys).not.toContain("maxQueueSize"); // 200 -> 200
    expect(keys).not.toContain("language"); // unchanged
    expect(keys).not.toContain("permissionConfig");
    expect(keys).not.toContain("djRoleId"); // mirror of permissionConfig (null -> ROLE)
    expect(keys).not.toContain("voteSkipPercentage"); // mirror of permissionConfig (70 -> 50)
    expect(keys).not.toContain("quickSetup");
    expect(set.djRoleId).toBe(ROLE);
    expect(set.voteSkipPercentage).toBe(50);
    expect(diff.find((d) => d.key === "defaultVolume")).toEqual({ key: "defaultVolume", before: 50, after: 70 });
  });
});
