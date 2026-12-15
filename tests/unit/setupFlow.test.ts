import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The flow talks to Discord, Mongo and the permission rules through these two modules: stub them.
const mocks = vi.hoisted(() => ({
  canUse: vi.fn(),
  apply: vi.fn(),
  undo: vi.fn(),
  counts: vi.fn(),
  postable: vi.fn(),
  current: vi.fn()
}));
vi.mock("../../utils/permissions", () => ({ canUse: mocks.canUse }));
vi.mock("../../services/quickSetup", () => ({
  applyQuickSetupForGuild: mocks.apply,
  undoQuickSetupForGuild: mocks.undo,
  fetchRoleMemberCountsBot: mocks.counts,
  postableTextChannels: mocks.postable,
  readSetupSettings: mocks.current
}));
// The real utils/permissions (for the router gate test) pulls in the player; it is never used there.
vi.mock("../../services/discordPlayer", () => ({ DiscordPlayerService: { getInstance: () => ({ getQueue: () => null }) } }));

import { ButtonStyle, ChannelType, MessageFlags, PermissionFlagsBits } from "discord.js";
import setupCommand from "../../commands/setup";
import en from "../../locales/en.json";
import {
  SESSION_TTL_MS,
  buildSetupView,
  clearSetupSessions,
  getSetupSession,
  languageOptions,
  openSetup,
  recommendedInput,
  type SetupSession,
  type SetupViewContext
} from "../../services/setupFlow";
import { buildApply, type QuickSetupInput } from "../../shared/quickSetup";
import { getComponentHandler } from "../../structs/componentRouter";
import { BOT_LOCALES, i18n } from "../../utils/i18n";
import { DEFAULT_MAX_QUEUE_SIZE } from "../../shared/queueLimits";

const GUILD_ID = "100000000000000001";
const USER_ID = "200000000000000002";
const OTHER_ID = "200000000000000009";
const ROLE = "300000000000000003";
const DELETED_ROLE = "300000000000000004";
const CHANNEL = "500000000000000005";

/** A defaults-filled settings document, as services/quickSetup's `readSetupSettings` returns it. */
const defaults = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  guildId: GUILD_ID,
  language: "auto",
  djRoleId: null,
  permissionConfig: null,
  maxVolume: 100,
  allowedTextChannels: [],
  autoplay: false,
  preventDuplicates: false,
  maxQueueSize: 100,
  maxSongDuration: 0,
  defaultVolume: 80,
  autoLeaveEmpty: true,
  autoLeaveTimeout: 300,
  voteSkipPercentage: 50,
  quickSetup: null,
  ...over
});

let stored: Record<string, unknown>;

/** What applyQuickSetupForGuild answers on success: the settings as saved (here: the stored fixture). */
const applied = (noop = false) => ({ ok: true as const, noop, settings: structuredClone(stored) });

const guild = (over: Record<string, unknown> = {}) =>
  ({
    id: GUILD_ID,
    name: "Test Server",
    memberCount: 50,
    roles: { cache: new Map([[ROLE, { id: ROLE, managed: false }]]) },
    ...over
  }) as any;

function interaction(kind: "slash" | "component", customId = "", over: Record<string, unknown> = {}) {
  const i: any = {
    customId,
    guildId: GUILD_ID,
    guild: guild(),
    user: { id: USER_ID },
    values: [],
    deferred: false,
    replied: false,
    inCachedGuild: () => true,
    isMessageComponent: () => kind === "component",
    isChatInputCommand: () => kind === "slash",
    isButton: () => kind === "component",
    isStringSelectMenu: () => false,
    isRoleSelectMenu: () => false,
    isChannelSelectMenu: () => false,
    reply: vi.fn(async () => {
      i.replied = true;
    }),
    deferReply: vi.fn(async () => {
      i.deferred = true;
    }),
    deferUpdate: vi.fn(async () => {
      i.deferred = true;
    }),
    editReply: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined),
    ...over
  };
  return i;
}

/** Press a component: route its custom id like structs/Bot.ts does. */
async function press(customId: string, over: Record<string, unknown> = {}) {
  const found = getComponentHandler(customId);
  expect(found, `no handler for ${customId}`).not.toBeNull();
  const i = interaction("component", customId, over);
  await found!.handler(i, found!.args);
  return i;
}

const toJson = (component: any) => (typeof component?.toJSON === "function" ? component.toJSON() : component);

/** Everything a reply/edit carried, as one JSON string (for "does it say X"). */
function payloadText(mock: any, call = -1): string {
  const calls = mock.mock.calls;
  const payload = calls.at(call)?.[0] ?? {};
  return JSON.stringify({ content: payload.content ?? null, components: (payload.components ?? []).map(toJson) });
}

function customIds(json: unknown): string[] {
  const ids: string[] = [];
  const walk = (node: any) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === "object") {
      if (typeof node.custom_id === "string") ids.push(node.custom_id);
      Object.values(node).forEach(walk);
    }
  };
  walk(json);
  return ids;
}

function buttons(json: unknown): any[] {
  const found: any[] = [];
  const walk = (node: any) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === "object") {
      if (node.type === 2) found.push(node);
      Object.values(node).forEach(walk);
    }
  };
  walk(json);
  return found;
}

/** Open the flow as an admin and return the new session's id. */
async function openAsAdmin(over: Record<string, unknown> = {}): Promise<{ sid: string; open: any }> {
  const open = interaction("slash", "", over);
  await openSetup(open);
  const payload = open.reply.mock.calls.at(-1)?.[0] ?? open.editReply.mock.calls.at(-1)?.[0];
  const id = customIds((payload?.components ?? []).map(toJson)).find((c) => c.startsWith("setup:"));
  expect(id, "the setup view has setup:<action>:<sessionId> buttons").toBeTruthy();
  return { sid: id!.split(":")[2], open };
}

/** Friends walk: preset -> language -> channel. */
async function toChannelStep(sid: string): Promise<void> {
  await press(`setup:preset:${sid}:friends`);
  await press(`setup:next:${sid}:language`);
  expect(getSetupSession(sid)!.step).toBe("channel");
}

beforeEach(() => {
  vi.useRealTimers();
  clearSetupSessions();
  stored = defaults();
  mocks.canUse.mockReset().mockResolvedValue({ ok: true });
  mocks.apply.mockReset().mockImplementation(async () => applied());
  mocks.undo.mockReset().mockResolvedValue({ ok: true, editedSince: false });
  mocks.counts.mockReset().mockResolvedValue(null);
  mocks.postable.mockReset().mockReturnValue([{ id: CHANNEL, name: "music" }]);
  mocks.current.mockReset().mockImplementation(async () => structuredClone(stored));
});

afterEach(() => {
  vi.useRealTimers();
});

// ------------------------------------------------------------------ command

describe("/setup command", () => {
  it("is hidden from regular members (Manage Server) and described in English", () => {
    const json = setupCommand.data.toJSON();
    expect(json.name).toBe("setup");
    expect(json.default_member_permissions).toBe(PermissionFlagsBits.ManageGuild.toString());
    expect(json.description).toBe(en.setup.description);
    expect(json.description.length).toBeLessThanOrEqual(100);
  });

  it("answers its components (and the welcome button setup:open) through the router", () => {
    expect(getComponentHandler("setup:open")).not.toBeNull();
    expect(getComponentHandler("setup:apply:abc")).not.toBeNull();
  });

  it("is self-gated: the router's generic denial is skipped and a non-admin gets setup.adminsOnly from the command", async () => {
    const real = await vi.importActual<typeof import("../../utils/permissions")>("../../utils/permissions");
    expect(real.slashCommandGroup("setup")).toBeNull();
    expect(real.slashCommandGroup("settings")).toBe("settings");

    // The slash path: structs/Bot.ts runs commandGate, then the command.
    const slash = interaction("slash", "", { commandName: "setup" });
    expect(await real.commandGate(slash)).toBeNull();
    mocks.canUse.mockResolvedValue({ ok: false, reason: "needs_admin" });
    await setupCommand.execute(slash);

    expect(slash.reply).toHaveBeenCalledTimes(1);
    expect(slash.reply.mock.calls[0][0].content).toContain(en.setup.adminsOnly);
    expect(slash.reply.mock.calls[0][0].flags & MessageFlags.Ephemeral).toBeTruthy();
  }, 30_000); // vi.importActual loads the real permissions module (and its imports): seconds under a loaded runner
});

// --------------------------------------------------------- language options

describe("languageOptions", () => {
  const known = new Set<string>(["auto", ...BOT_LOCALES]);

  it("fits Discord's 25-option cap with auto first and the current language second", () => {
    const options = languageOptions("ja");
    expect(options.length).toBeLessThanOrEqual(25);
    expect(options[0].value).toBe("auto");
    expect(options[1].value).toBe("ja");
    expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
    for (const option of options) {
      expect(known.has(option.value)).toBe(true);
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.label.length).toBeLessThanOrEqual(100);
    }
  });

  it("labels auto as each member's own Discord language and keeps the most-used locales (Chinese in, Māori out)", () => {
    const options = languageOptions("auto");
    const values = options.map((o) => o.value);
    expect(options.length).toBeLessThanOrEqual(25);
    expect(options[0]).toEqual({ value: "auto", label: en.setup.language.auto });
    expect(values.filter((v) => v === "auto")).toHaveLength(1);
    expect(values.slice(1, 4)).toEqual(["en", "es", "pt_br"]);
    expect(values).toContain("zh_cn");
    expect(values).toContain("zh_tw");
    expect(values).toContain("vi");
    expect(values).not.toContain("mi");
  });

  it("puts a rarely used current language second, still within 25", () => {
    const options = languageOptions("bg");
    expect(options.length).toBeLessThanOrEqual(25);
    expect(options[0].value).toBe("auto");
    expect(options[1].value).toBe("bg");
    expect(options.filter((o) => o.value === "bg")).toHaveLength(1);
    expect(options.map((o) => o.value)).toContain("zh_cn");

    const maori = languageOptions("mi").map((o) => o.value);
    expect(maori.slice(0, 2)).toEqual(["auto", "mi"]);
  });

  it("never offers an unknown stored value", () => {
    const options = languageOptions("xx");
    expect(options[0].value).toBe("auto");
    expect(options.map((o) => o.value)).not.toContain("xx");
    expect(options[1].value).toBe("en");
  });
});

// ---------------------------------------------------------- use recommended

describe("recommendedInput", () => {
  const live = { roleIds: new Set([ROLE]), counts: null };

  it("is the recommended preset, no new DJ role, the current language and channels kept", () => {
    expect(recommendedInput(50, defaults({ djRoleId: ROLE, language: "es" }), live)).toEqual({
      preset: "community",
      djRoleId: null,
      language: "es",
      textChannel: "keep"
    });
    expect(recommendedInput(50, defaults(), live)).toEqual({ preset: "friends", djRoleId: null, language: "auto", textChannel: "keep" });
    expect(recommendedInput(10, defaults({ djRoleId: ROLE }), live)).toMatchObject({ preset: "friends" });
    expect(recommendedInput(50, defaults({ language: undefined }), live)).toMatchObject({ language: "auto" });
  });

  it("is Friends on a 50-member server whose DJ role was deleted or has nobody", () => {
    expect(recommendedInput(50, defaults({ djRoleId: DELETED_ROLE }), live)).toMatchObject({ preset: "friends" });
    expect(recommendedInput(50, defaults({ djRoleId: ROLE }), { roleIds: new Set([ROLE]), counts: { [ROLE]: 0 } })).toMatchObject({ preset: "friends" });
    expect(recommendedInput(50, defaults({ djRoleId: ROLE }), { roleIds: new Set([ROLE]), counts: { [ROLE]: 3 } })).toMatchObject({ preset: "community" });
  });
});

// ------------------------------------------------------------- open & gates

describe("openSetup", () => {
  it("tells a member without the settings group that only admins can run it, privately", async () => {
    mocks.canUse.mockResolvedValue({ ok: false, reason: "needs_admin" });
    const open = interaction("slash");

    await openSetup(open);

    expect(mocks.canUse).toHaveBeenCalledWith(open, "settings");
    expect(open.reply).toHaveBeenCalledTimes(1);
    const payload = open.reply.mock.calls[0][0];
    expect(payload.flags & MessageFlags.Ephemeral).toBeTruthy();
    expect(payload.content).toContain(en.setup.adminsOnly);
    expect(customIds((payload.components ?? []).map(toJson)).filter((c) => /^setup:\w+:/.test(c))).toEqual([]);
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("does the same for the welcome message's setup:open button", async () => {
    mocks.canUse.mockResolvedValue({ ok: false, reason: "needs_admin" });

    const i = await press("setup:open");

    expect(i.reply).toHaveBeenCalledTimes(1);
    expect(i.reply.mock.calls[0][0].content).toContain(en.setup.adminsOnly);
    expect(i.reply.mock.calls[0][0].flags & MessageFlags.Ephemeral).toBeTruthy();
  });

  it("opens an ephemeral Components V2 flow on the preset step, the recommended preset primary", async () => {
    stored = defaults({ djRoleId: ROLE });
    const open = interaction("slash");

    await openSetup(open);

    const payload = open.reply.mock.calls.at(-1)?.[0] ?? open.editReply.mock.calls.at(-1)?.[0];
    expect(payload.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    if (open.reply.mock.calls.length) expect(open.reply.mock.calls[0][0].flags & MessageFlags.Ephemeral).toBeTruthy();
    if (open.deferReply.mock.calls.length) expect(open.deferReply.mock.calls[0][0].flags & MessageFlags.Ephemeral).toBeTruthy();
    const json = (payload.components ?? []).map(toJson);
    const presetButtons = buttons(json).filter((b) => /^setup:preset:/.test(b.custom_id));
    expect(presetButtons.map((b) => b.custom_id.split(":")[3])).toEqual(["friends", "community", "djs"]);
    // 50 members and a DJ role: Community is recommended.
    expect(presetButtons.find((b) => b.custom_id.endsWith(":community")).style).toBe(ButtonStyle.Primary);
    expect(presetButtons.find((b) => b.custom_id.endsWith(":friends")).style).not.toBe(ButtonStyle.Primary);
    expect(buttons(json).some((b) => /^setup:rec:/.test(b.custom_id))).toBe(true);
  });

  /** The style of each preset button on the first screen. */
  async function presetStyles(): Promise<Record<string, number>> {
    const open = interaction("slash");
    await openSetup(open);
    const payload = open.reply.mock.calls.at(-1)?.[0] ?? open.editReply.mock.calls.at(-1)?.[0];
    const presetButtons = buttons((payload.components ?? []).map(toJson)).filter((b) => /^setup:preset:/.test(b.custom_id));
    return Object.fromEntries(presetButtons.map((b) => [b.custom_id.split(":")[3], b.style]));
  }

  it("recommends Friends on a 50-member server whose DJ role was deleted, and on one whose DJ role has nobody", async () => {
    stored = defaults({ djRoleId: DELETED_ROLE });
    expect((await presetStyles()).friends).toBe(ButtonStyle.Primary);

    stored = defaults({ djRoleId: ROLE });
    mocks.counts.mockResolvedValue({ [ROLE]: 0 });
    expect((await presetStyles()).friends).toBe(ButtonStyle.Primary);

    mocks.counts.mockResolvedValue({ [ROLE]: 6 });
    expect((await presetStyles()).community).toBe(ButtonStyle.Primary);
  });

  it("says the database couldn't be reached, privately, and starts nothing", async () => {
    mocks.current.mockResolvedValue(null);
    const open = interaction("slash");

    await openSetup(open);

    const payload = open.editReply.mock.calls.at(-1)?.[0] ?? open.reply.mock.calls.at(-1)?.[0];
    expect(payload.content).toContain(en.setup.dbDown);
    expect(customIds((payload.components ?? []).map(toJson)).filter((c) => /^setup:\w+:/.test(c))).toEqual([]);
    if (open.deferReply.mock.calls.length) expect(open.deferReply.mock.calls[0][0].flags & MessageFlags.Ephemeral).toBeTruthy();
    else expect(payload.flags & MessageFlags.Ephemeral).toBeTruthy();
  });
});

describe("session guards", () => {
  it("answers an unknown session (or one from before a restart) with a private 'expired', and writes nothing", async () => {
    const i = await press("setup:apply:nosuchsession");

    expect(i.reply).toHaveBeenCalledTimes(1);
    const payload = i.reply.mock.calls[0][0];
    expect(payload.flags & MessageFlags.Ephemeral).toBeTruthy();
    expect(payload.content).toContain(en.setup.expired);
    expect(i.editReply).not.toHaveBeenCalled();
    expect(i.update).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("expires a session 10 minutes after its last use, and writes nothing", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
    const { sid } = await openAsAdmin();

    vi.setSystemTime(Date.now() + SESSION_TTL_MS + 1);
    const i = await press(`setup:apply:${sid}`);

    expect(i.reply.mock.calls[0][0].content).toContain(en.setup.expired);
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(getSetupSession(sid)).toBeNull();
  });

  it("keeps a session alive while it is being used", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
    const { sid } = await openAsAdmin();

    vi.setSystemTime(Date.now() + SESSION_TTL_MS - 1000);
    const i = await press(`setup:rec:${sid}`);

    expect(i.reply).not.toHaveBeenCalled();
    expect(getSetupSession(sid)?.step).toBe("summary");
  });

  it("refuses someone else's buttons", async () => {
    const { sid } = await openAsAdmin();

    const i = await press(`setup:apply:${sid}`, { user: { id: OTHER_ID } });

    expect(i.reply).toHaveBeenCalledTimes(1);
    expect(i.reply.mock.calls[0][0].content).toContain(en.setup.notYours);
    expect(i.reply.mock.calls[0][0].flags & MessageFlags.Ephemeral).toBeTruthy();
    expect(mocks.apply).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- the walk

describe("use recommended and finish", () => {
  it("goes to the summary with the recommended preset, no new DJ role, the current language and channels kept", async () => {
    stored = defaults({ djRoleId: ROLE, language: "es" });
    const { sid } = await openAsAdmin();

    const i = await press(`setup:rec:${sid}`);

    const session = getSetupSession(sid)!;
    expect(session.step).toBe("summary");
    expect(session.input).toEqual({ preset: "community", djRoleId: null, language: "es", textChannel: "keep" });
    expect(payloadText(i.editReply)).toContain(en.setup.summary.heading);
  });

  it("is Friends on a server without a DJ role", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);
    expect(getSetupSession(sid)!.input).toEqual({ preset: "friends", djRoleId: null, language: "auto", textChannel: "keep" });
  });

  it("is Friends on a 50-member server whose only DJ role was deleted", async () => {
    stored = defaults({ djRoleId: DELETED_ROLE });
    const { sid } = await openAsAdmin();

    const i = await press(`setup:rec:${sid}`);

    expect(getSetupSession(sid)!.input.preset).toBe("friends");
    expect(payloadText(i.editReply)).not.toContain(en.setup.warning.no_dj_role);
  });

  it("changes nothing and says the database couldn't be reached when the settings can't be read", async () => {
    const { sid } = await openAsAdmin();
    mocks.current.mockResolvedValue(null);

    const i = await press(`setup:rec:${sid}`);

    expect(getSetupSession(sid)!.step).toBe("preset");
    expect(i.editReply).not.toHaveBeenCalled();
    expect(i.followUp).toHaveBeenCalledTimes(1);
    expect(i.followUp.mock.calls[0][0].content).toContain(en.setup.dbDown);
    expect(i.followUp.mock.calls[0][0].flags & MessageFlags.Ephemeral).toBeTruthy();

    // A plain step change whose redraw needs the settings is rolled back too.
    await press(`setup:preset:${sid}:community`);
    expect(getSetupSession(sid)!.step).toBe("preset");
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("skips the DJ role step for Friends and asks it for Community", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:preset:${sid}:friends`);
    expect(getSetupSession(sid)!.step).toBe("language");
    await press(`setup:back:${sid}:language`);
    await press(`setup:preset:${sid}:community`);
    expect(getSetupSession(sid)!.step).toBe("role");
  });
});

describe("stale presses (a double click queued behind the first press)", () => {
  const select = (values: string[], kind: "role" | "channel") => ({
    isButton: () => false,
    ...(kind === "role" ? { isRoleSelectMenu: () => true } : { isChannelSelectMenu: () => true }),
    values
  });

  it("a second Next drawn on the same step does not skip the next step", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:preset:${sid}:community`);
    expect(getSetupSession(sid)!.step).toBe("role");

    await press(`setup:next:${sid}:role`);
    const stale = await press(`setup:next:${sid}:role`);

    expect(getSetupSession(sid)!.step).toBe("language");
    expect(stale.reply).not.toHaveBeenCalled();
    expect(payloadText(stale.editReply)).toContain(en.setup.language.heading);
  });

  it("two concurrent Next presses move one step", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:preset:${sid}:community`);

    await Promise.all([press(`setup:next:${sid}:role`), press(`setup:next:${sid}:role`)]);

    expect(getSetupSession(sid)!.step).toBe("language");
  });

  it("a Back queued behind Apply leaves the done view alone", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);

    await press(`setup:apply:${sid}`);
    const stale = await press(`setup:back:${sid}:summary`);

    expect(getSetupSession(sid)!.step).toBe("done");
    expect(payloadText(stale.editReply)).toContain(en.setup.done.heading);
  });

  it("ignores a press for a component the current step doesn't draw", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);
    const before = structuredClone(getSetupSession(sid)!.input);

    await press(`setup:preset:${sid}:djs`);
    await press(`setup:chan:${sid}`, select([CHANNEL], "channel"));
    await press(`setup:role:${sid}`, select([ROLE], "role"));

    expect(getSetupSession(sid)!.step).toBe("summary");
    expect(getSetupSession(sid)!.input).toEqual(before);
  });
});

describe("channel step", () => {
  it("refuses a channel Bypass cannot post in and keeps the previous choice", async () => {
    mocks.postable.mockReturnValue([]);
    const { sid } = await openAsAdmin();
    await toChannelStep(sid);

    const i = await press(`setup:chan:${sid}`, { isButton: () => false, isChannelSelectMenu: () => true, values: [CHANNEL] });

    expect(getSetupSession(sid)!.input.textChannel).toBe("keep");
    expect(payloadText(i.editReply)).toContain(`<#${CHANNEL}>`);
  });
});

// -------------------------------------------------------------------- apply

describe("apply", () => {
  it("applies with the session's input and the presser's id", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);

    const i = await press(`setup:apply:${sid}`);

    expect(mocks.apply).toHaveBeenCalledTimes(1);
    const [g, input, userId] = mocks.apply.mock.calls[0];
    expect(g.id).toBe(GUILD_ID);
    expect(input).toEqual({ preset: "friends", djRoleId: null, language: "auto", textChannel: "keep" });
    expect(userId).toBe(USER_ID);
    expect(getSetupSession(sid)!.step).toBe("done");
    expect(payloadText(i.editReply)).toContain(en.setup.done.heading);
  });

  it("pressed twice: the second press reaches the service, which reports a no-op, and the view says it is already applied", async () => {
    mocks.apply.mockImplementationOnce(async () => applied(false)).mockImplementationOnce(async () => applied(true));
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);

    const first = await press(`setup:apply:${sid}`);
    const second = await press(`setup:apply:${sid}`);

    expect(mocks.apply).toHaveBeenCalledTimes(2);
    expect(first.reply).not.toHaveBeenCalled();
    expect(second.reply).not.toHaveBeenCalled();
    const text = payloadText(second.editReply);
    expect(text).toContain(en.setup.done.noop);
    expect(text).not.toContain(en.setup.dbDown);
  });

  it("serializes two concurrent presses, so the second one sees the first one's write", async () => {
    let writes = 0;
    mocks.apply.mockImplementation(async () => {
      const noop = writes > 0;
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (!noop) writes++;
      return applied(noop);
    });
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);

    const [a, b] = await Promise.all([press(`setup:apply:${sid}`), press(`setup:apply:${sid}`)]);

    expect(writes).toBe(1);
    expect(payloadText(a.editReply)).toContain(en.setup.done.heading);
    expect(payloadText(b.editReply)).toContain(en.setup.done.noop);
  });

  it("re-checks the settings group before writing", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);
    mocks.canUse.mockResolvedValue({ ok: false, reason: "needs_admin" });

    const i = await press(`setup:apply:${sid}`);

    expect(mocks.apply).not.toHaveBeenCalled();
    expect(payloadText(i.reply) + payloadText(i.followUp)).toContain(en.setup.adminsOnly);
  });

  it("re-checks that Bypass can post in the chosen channel, and writes nothing when it cannot", async () => {
    const { sid } = await openAsAdmin();
    await toChannelStep(sid);
    await press(`setup:chan:${sid}`, { isButton: () => false, isChannelSelectMenu: () => true, values: [CHANNEL] });
    expect(getSetupSession(sid)!.input.textChannel).toBe(CHANNEL);
    await press(`setup:next:${sid}:channel`);
    expect(getSetupSession(sid)!.step).toBe("summary");
    mocks.postable.mockReturnValue([]);

    const i = await press(`setup:apply:${sid}`);

    expect(mocks.apply).not.toHaveBeenCalled();
    expect(getSetupSession(sid)!.step).not.toBe("done");
    expect(payloadText(i.editReply)).toContain(`<#${CHANNEL}>`);
  });

  it("says the database couldn't be reached, with nothing changed, and keeps Apply available", async () => {
    mocks.apply.mockResolvedValue({ ok: false, reason: "db" });
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);

    const i = await press(`setup:apply:${sid}`);

    const text = payloadText(i.editReply);
    expect(text).toContain(en.setup.dbDown);
    expect(customIds(JSON.parse(text))).toContain(`setup:apply:${sid}`);
  });

  it("never claims the chosen role became a DJ role unless the saved rules say so", async () => {
    stored = defaults();
    const { sid } = await openAsAdmin();
    await press(`setup:preset:${sid}:community`);
    await press(`setup:role:${sid}`, { isButton: () => false, isRoleSelectMenu: () => true, values: [ROLE] });
    await press(`setup:next:${sid}:role`);
    await press(`setup:next:${sid}:language`);
    await press(`setup:next:${sid}:channel`);
    expect(getSetupSession(sid)!.step).toBe("summary");
    // The server is at the 25 DJ role cap: the write leaves ROLE out.
    mocks.apply.mockImplementation(async () => {
      stored = defaults({ permissionConfig: { djRoles: Array.from({ length: 25 }, (_, n) => `9${String(n).padStart(17, "0")}`) } });
      return applied();
    });

    const i = await press(`setup:apply:${sid}`);

    const text = payloadText(i.editReply);
    expect(text).not.toContain(en.setup.done.roleAdded.replace("{role}", `<@&${ROLE}>`));
    expect(text).toContain(en.setup.done.roleSkipped.replace("{role}", `<@&${ROLE}>`));
  });
});

// --------------------------------------------------------------------- undo

describe("undo", () => {
  it("asks first, then undoes once", async () => {
    const { sid } = await openAsAdmin();
    await press(`setup:rec:${sid}`);
    await press(`setup:apply:${sid}`);
    stored = defaults({
      quickSetup: { preset: "friends", surface: "discord", appliedAt: new Date().toISOString(), appliedBy: USER_ID, previous: { autoplay: false }, applied: { autoplay: true } },
      autoplay: true
    });

    const ask = await press(`setup:undo:${sid}`);
    expect(mocks.undo).not.toHaveBeenCalled();
    expect(payloadText(ask.editReply)).toContain(en.setup.undo.confirmTitle);

    const confirm = await press(`setup:undoyes:${sid}`);
    expect(mocks.undo).toHaveBeenCalledTimes(1);
    expect(payloadText(confirm.editReply)).toContain(en.setup.undo.undone);
  });

  /** Community with a new DJ role, applied, then the undo confirmation open. */
  async function appliedThenConfirming(): Promise<string> {
    const { sid } = await openAsAdmin();
    await press(`setup:preset:${sid}:community`);
    await press(`setup:role:${sid}`, { isButton: () => false, isRoleSelectMenu: () => true, values: [ROLE] });
    await press(`setup:next:${sid}:role`);
    await press(`setup:next:${sid}:language`);
    await press(`setup:next:${sid}:channel`);
    expect(getSetupSession(sid)!.step).toBe("summary");
    mocks.apply.mockImplementation(async () => {
      stored = defaults({
        djRoleId: ROLE,
        permissionConfig: { djRoles: [ROLE] },
        quickSetup: { preset: "community", surface: "discord", appliedAt: new Date().toISOString(), appliedBy: USER_ID, previous: { djRoleId: null }, applied: { djRoleId: ROLE } }
      });
      return applied();
    });
    await press(`setup:apply:${sid}`);
    await press(`setup:undo:${sid}`);
    expect(getSetupSession(sid)!.step).toBe("undoConfirm");
    // The service's real answers: the first undo goes through, a second one finds nothing left.
    mocks.undo.mockReset().mockResolvedValueOnce({ ok: true, editedSince: false }).mockResolvedValue({ ok: false, reason: "none" });
    return sid;
  }

  function expectUndoneView(text: string) {
    expect(text).toContain(en.setup.undo.undone);
    expect(text).not.toContain(en.setup.done.heading);
    expect(text).not.toContain(en.setup.done.roleSkipped.replace("{role}", `<@&${ROLE}>`));
    expect(text).not.toContain(en.setup.undo.none);
  }

  it("says the database couldn't be reached when the undo can't be written", async () => {
    const sid = await appliedThenConfirming();
    mocks.undo.mockReset().mockResolvedValue({ ok: false, reason: "db" });

    const i = await press(`setup:undoyes:${sid}`);

    expect(getSetupSession(sid)!.step).toBe("undoConfirm");
    expect(payloadText(i.editReply)).toContain(en.setup.dbDown);
  });

  it("a double-clicked confirm undoes once and keeps saying it was undone", async () => {
    const sid = await appliedThenConfirming();

    const first = await press(`setup:undoyes:${sid}`);
    const second = await press(`setup:undoyes:${sid}`);

    expect(mocks.undo).toHaveBeenCalledTimes(1);
    expect(getSetupSession(sid)!.step).toBe("undone");
    expectUndoneView(payloadText(first.editReply));
    expectUndoneView(payloadText(second.editReply));
  });

  it("two concurrent confirms undo once", async () => {
    const sid = await appliedThenConfirming();

    const [a, b] = await Promise.all([press(`setup:undoyes:${sid}`), press(`setup:undoyes:${sid}`)]);

    expect(mocks.undo).toHaveBeenCalledTimes(1);
    expectUndoneView(payloadText(a.editReply));
    expectUndoneView(payloadText(b.editReply));
  });
});

// --------------------------------------------------------------- the views

describe("buildSetupView", () => {
  const t = (key: string, params?: Record<string, unknown>) => (params ? `${key}${JSON.stringify(params)}` : key);
  const ctx = (over: Partial<SetupViewContext> = {}): SetupViewContext => ({
    t,
    guildName: "Test Server",
    current: defaults(),
    roleIds: new Set([ROLE]),
    counts: null,
    now: new Date("2026-11-29T12:00:00Z"),
    ...over
  });
  const session = (input: Partial<QuickSetupInput>, over: Partial<SetupSession> = {}): SetupSession => ({
    id: "s1",
    guildId: GUILD_ID,
    userId: USER_ID,
    input: { preset: "community", djRoleId: null, language: "auto", textChannel: "keep", ...input },
    step: "summary",
    expiresAt: Date.now() + SESSION_TTL_MS,
    recommended: "friends",
    returnTo: null,
    notice: null,
    ...over
  });
  const json = (view: any) => view.toJSON();

  it("summarises what members can do, warns about a DJ preset without a DJ role, and still offers Apply", () => {
    const view = json(buildSetupView(session({ preset: "community" }), ctx()));
    const text = JSON.stringify(view);
    expect(text).toContain("setup.summary.play.everyone");
    expect(text).toContain("setup.summary.control.dj");
    expect(text).toContain("setup.warning.no_dj_role");
    const ids = customIds(view);
    expect(ids).toContain("setup:pickrole:s1");
    expect(ids).toContain("setup:friends:s1");
    expect(ids).toContain("setup:apply:s1");
  });

  it("warns that there is no DJ role when the server's DJ role was deleted or has nobody", () => {
    const withDj = defaults({ djRoleId: ROLE });
    const community = session({ preset: "community", djRoleId: null });
    const live = JSON.stringify(json(buildSetupView(community, ctx({ current: withDj }))));
    expect(live).not.toContain("setup.warning.no_dj_role");

    const deleted = JSON.stringify(json(buildSetupView(community, ctx({ current: withDj, roleIds: new Set() }))));
    expect(deleted).toContain("setup.warning.no_dj_role");

    const empty = JSON.stringify(json(buildSetupView(community, ctx({ current: withDj, counts: { [ROLE]: 0 } }))));
    expect(empty).toContain("setup.warning.no_dj_role");
  });

  it("lets the channel picker offer announcement channels as well as text channels", () => {
    const view = json(buildSetupView(session({}, { step: "channel" }), ctx()));
    const pickers: any[] = [];
    const walk = (node: any) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === "object") {
        if (node.type === 8) pickers.push(node);
        Object.values(node).forEach(walk);
      }
    };
    walk(view);
    expect(pickers).toHaveLength(1);
    expect(pickers[0].channel_types).toEqual(expect.arrayContaining([ChannelType.GuildText, ChannelType.GuildAnnouncement]));
  });

  it("treats a role missing from the counts as unknown, never as empty", () => {
    const missing = JSON.stringify(json(buildSetupView(session({ djRoleId: ROLE }), ctx({ counts: { other: 3 } }))));
    expect(missing).toContain("setup.warning.role_count_unknown");
    expect(missing).not.toContain("setup.warning.empty_role");

    const empty = JSON.stringify(json(buildSetupView(session({ djRoleId: ROLE }), ctx({ counts: { [ROLE]: 0 } }))));
    expect(empty).toContain("setup.warning.empty_role");

    const fine = JSON.stringify(json(buildSetupView(session({ djRoleId: ROLE }), ctx({ counts: { [ROLE]: 4 } }))));
    expect(fine).not.toContain("setup.warning.");
  });

  it("lists only the settings that change, and says so when nothing would", () => {
    const changes = JSON.stringify(json(buildSetupView(session({ preset: "community" }), ctx())));
    expect(changes).toContain("setup.change.maxQueueSize");
    expect(changes).not.toContain("setup.change.language");

    const same = defaults({ autoplay: true, preventDuplicates: false, maxQueueSize: DEFAULT_MAX_QUEUE_SIZE, maxSongDuration: 0, defaultVolume: 80, permissionConfig: null });
    const friends = session({ preset: "friends" });
    const rulesOnly = JSON.stringify(json(buildSetupView(friends, ctx({ current: same }))));
    // Friends on top of an open server only adds the rules; the plain settings are unchanged.
    expect(rulesOnly).not.toContain("setup.change.");
    expect(rulesOnly).toContain("setup.summary.noChanges");

    // Already exactly this setup: Apply would change nothing, and the summary says so.
    const preview = buildApply(same, friends.input, { surface: "discord", userId: USER_ID, now: new Date() });
    if (preview.noop) throw new Error("expected a write");
    const { quickSetup: _snapshot, ...written } = preview.set;
    const noop = JSON.stringify(json(buildSetupView(friends, ctx({ current: { ...same, ...written } }))));
    expect(noop).toContain("setup.summary.noop");
    expect(noop).not.toContain("setup.summary.noChanges");
  });

  it("offers the language select with at most 25 options, the chosen one preselected", () => {
    const view = json(buildSetupView(session({ language: "ja" }, { step: "language" }), ctx({ current: defaults({ language: "ja" }) })));
    const selects: any[] = [];
    const walk = (node: any) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === "object") {
        if (node.type === 3) selects.push(node);
        Object.values(node).forEach(walk);
      }
    };
    walk(view);
    expect(selects).toHaveLength(1);
    expect(selects[0].options.length).toBeLessThanOrEqual(25);
    expect(selects[0].options[0].value).toBe("auto");
    expect(selects[0].options.find((o: any) => o.default)?.value).toBe("ja");
  });

  it("keeps the busiest summary under Discord's 4000-character text limit (real English copy)", () => {
    const real = (key: string, params?: Record<string, unknown>) => (params ? i18n.__mf(key, params) : i18n.__(key));
    const busy = session({ preset: "community", djRoleId: ROLE, language: "pt_br", textChannel: CHANNEL });
    const current = defaults({ language: "ja", allowedTextChannels: ["1", "2", "3", "4", "5", "6"], defaultVolume: 95, maxQueueSize: 7, autoLeaveTimeout: 45 });
    const view = json(buildSetupView(busy, ctx({ t: real, current, counts: { [ROLE]: 0 } })));
    const texts: string[] = [];
    const walk = (node: any) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === "object") {
        if (node.type === 10 && typeof node.content === "string") texts.push(node.content);
        Object.values(node).forEach(walk);
      }
    };
    walk(view);
    const total = texts.join("").length;
    expect(texts.join("\n")).toContain(en.setup.warning.empty_role);
    expect(total).toBeLessThan(4000);
  });

  it("says nothing about the DJ role on a done view without an Apply result", () => {
    const text = JSON.stringify(json(buildSetupView(session({ djRoleId: ROLE }, { step: "done", result: undefined }), ctx())));
    expect(text).not.toContain("setup.done.roleSkipped");
    expect(text).not.toContain("setup.done.roleAdded");
  });

  it("points the language step to /settings language for the other languages", () => {
    const text = JSON.stringify(json(buildSetupView(session({}, { step: "language" }), ctx())));
    expect(text).toContain("setup.language.more");
    expect(text).toContain("/settings language");
  });

  it("preselects 'Keep as is' on the channel step", () => {
    const view = json(buildSetupView(session({}, { step: "channel" }), ctx()));
    const keep = buttons(view).find((b) => b.custom_id === "setup:keep:s1");
    const any = buttons(view).find((b) => b.custom_id === "setup:any:s1");
    expect(keep.style).toBe(ButtonStyle.Primary);
    expect(any.style).not.toBe(ButtonStyle.Primary);
  });
});
