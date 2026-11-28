import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig, emptyRule } from "../../../../shared/permissions";
import { handleConfirm } from "./confirm-handler";
import { confirmKey, memoryJtiStore, signConfirm } from "./confirm-token";
import { fakeAccess, fakeDeps, TEST_GUILD_ID, TEST_USER_ID, type FakeDepsOverrides } from "./tools/fake-deps";
import { getTool } from "./tools/registry";
import type { AssistantTool } from "./tools/types";

const U = TEST_USER_ID;
const G = TEST_GUILD_ID;
const C = "507f1f77bcf86cd799439011";
const key = confirmKey("test-secret");
const user = { id: U, name: "Tester" };
const settingsArgs = { guildId: G, changes: { maxVolume: 80 } };

afterEach(() => {
  vi.restoreAllMocks();
});

function depsWith(overrides: FakeDepsOverrides = {}) {
  return { key, jti: memoryJtiStore(), tools: fakeDeps(overrides) };
}

/** Settings group limited to admins, and the member is not one: the rules changed after the card was shown. */
function settingsDenied() {
  const config = createDefaultConfig();
  config.groups.settings = emptyRule("admins");
  return depsWith({ resolveAccess: vi.fn(async (guildId: string) => fakeAccess({ guildId, config, isAdmin: false })) });
}

const sign = (tool: string, args: unknown, userId = U, now?: number) => signConfirm({ userId, tool, args }, key, now).token;

describe("handleConfirm", () => {
  it("runs a confirmed action once and refuses the replay", async () => {
    const deps = depsWith();
    const token = sign("update_settings", settingsArgs);
    expect(await handleConfirm({ token, user }, deps)).toMatchObject({ status: 200, body: { ok: true } });
    expect(await handleConfirm({ token, user }, deps)).toMatchObject({ status: 409, body: { ok: false, message: "Already confirmed." } });
    expect(deps.tools.applySettings).toHaveBeenCalledTimes(1);
  });

  it("reports what the action did", async () => {
    const deps = depsWith({ applySettings: vi.fn(async () => ({ ok: true as const, settings: {}, changed: ["maxVolume", "defaultVolume"] })) });
    expect(await handleConfirm({ token: sign("update_settings", settingsArgs), user }, deps)).toEqual({
      status: 200,
      body: { ok: true, message: "Saved: Max volume, Default volume." },
    });
    expect(deps.tools.applySettings).toHaveBeenCalledWith(fakeAccess(), { maxVolume: 80 });
  });

  it("refuses another user's token and re-checks permissions before running", async () => {
    const deps = depsWith();
    const token = sign("update_settings", settingsArgs);
    expect(await handleConfirm({ token, user: { id: "999999999999999999", name: "x" } }, deps)).toMatchObject({ status: 403, body: { ok: false } });
    expect(deps.tools.applySettings).not.toHaveBeenCalled();
    // Another member's attempt does not burn the token for its owner.
    expect((await handleConfirm({ token, user }, deps)).status).toBe(200);

    const fresh = sign("update_settings", settingsArgs);
    const depsWhereSettingsDenied = settingsDenied();
    const refused = await handleConfirm({ token: fresh, user }, depsWhereSettingsDenied);
    expect(refused).toEqual({
      status: 403,
      body: { ok: false, error: "not_allowed", message: 'Not allowed: "Server settings" is limited to server admins. Server admins can change this on the dashboard.' },
    });
    expect(depsWhereSettingsDenied.tools.applySettings).not.toHaveBeenCalled();
  });

  it("asks anonymous callers to sign in and explains expiry", async () => {
    const deps = depsWith();
    expect(await handleConfirm({ token: sign("update_settings", settingsArgs), user: null }, deps)).toMatchObject({ status: 401, body: { ok: false } });

    const old = sign("update_settings", settingsArgs, U, Date.now() - 6 * 60 * 1000);
    expect(await handleConfirm({ token: old, user }, deps)).toEqual({
      status: 400,
      body: { ok: false, error: "expired", message: "This confirmation expired. Ask again." },
    });
    expect(deps.tools.applySettings).not.toHaveBeenCalled();
  });

  it("checks expiry against the injected clock", async () => {
    const token = sign("update_settings", settingsArgs);
    const later = { ...depsWith(), now: Date.now() + 5 * 60 * 1000 + 1 };
    expect(await handleConfirm({ token, user }, later)).toMatchObject({ status: 400, body: { error: "expired" } });
  });

  it("refuses tokens that are forged, malformed or not a string", async () => {
    const deps = depsWith();
    const forged = signConfirm({ userId: U, tool: "update_settings", args: settingsArgs }, confirmKey("other-secret")).token;
    for (const token of [forged, "garbage", "", 42, null, undefined, { token: "x" }]) {
      expect(await handleConfirm({ token, user }, deps), String(token)).toMatchObject({ status: 400, body: { ok: false, message: "This confirmation is not valid. Ask again." } });
    }
    expect(deps.tools.applySettings).not.toHaveBeenCalled();
  });

  it("refuses a token for a tool that is unknown or never needs a confirmation", async () => {
    const deps = depsWith();
    expect(await handleConfirm({ token: sign("drop_database", {}), user }, deps)).toMatchObject({ status: 400, body: { ok: false } });
    expect(await handleConfirm({ token: sign("get_player", { guildId: G, instance: 1 }), user }, deps)).toMatchObject({ status: 400, body: { ok: false } });
    // `player` confirms only stop, clear and leave; a signed pause is refused rather than run.
    expect(await handleConfirm({ token: sign("player", { guildId: G, command: "pause" }), user }, deps)).toMatchObject({ status: 400, body: { ok: false } });
    expect(deps.tools.runCommand).not.toHaveBeenCalled();
    expect(deps.tools.readPlayback).not.toHaveBeenCalled();
  });

  it("refuses signed arguments the tool cannot parse", async () => {
    const deps = depsWith();
    expect(await handleConfirm({ token: sign("update_settings", { guildId: "not-a-server", changes: { maxVolume: 80 } }), user }, deps)).toMatchObject({
      status: 400,
      body: { ok: false, error: "invalid" },
    });
    expect(deps.tools.resolveAccess).not.toHaveBeenCalled();
  });

  it("refuses when the re-check says the change no longer applies", async () => {
    const deps = depsWith({ resolveAccess: vi.fn(async (guildId: string) => fakeAccess({ guildId, settings: { maxVolume: 80 } })) });
    expect(await handleConfirm({ token: sign("update_settings", settingsArgs), user }, deps)).toEqual({
      status: 400,
      body: { ok: false, error: "invalid", message: "Nothing would change." },
    });
    expect(deps.tools.applySettings).not.toHaveBeenCalled();
  });

  it("answers 403 when Bypass left the server, and 401 when the Discord session is gone", async () => {
    const gone = depsWith({ resolveAccess: vi.fn(async () => Promise.reject({ status: 404, message: "Bypass is not in this server", details: { code: "bot_missing" } })) });
    expect(await handleConfirm({ token: sign("update_settings", settingsArgs), user }, gone)).toMatchObject({ status: 403, body: { error: "not_in_server" } });
    const expired = depsWith({ resolveAccess: vi.fn(async () => Promise.reject({ status: 401, message: "Unauthorized" })) });
    expect(await handleConfirm({ token: sign("update_settings", settingsArgs), user }, expired)).toMatchObject({ status: 401, body: { error: "sign_in_required" } });
  });

  it("executes the signed arguments, not ones the re-check derives", async () => {
    vi.spyOn(getTool("update_settings") as Required<AssistantTool>, "prepare").mockResolvedValue({ card: { title: "x", lines: [] }, args: { guildId: G, changes: { maxVolume: 5 } } });
    const deps = depsWith();
    expect((await handleConfirm({ token: sign("update_settings", settingsArgs), user }, deps)).status).toBe(200);
    expect(deps.tools.applySettings).toHaveBeenCalledWith(fakeAccess(), { maxVolume: 80 });
  });

  it("maps a failed action like a failed re-check", async () => {
    const deps = depsWith({ applySettings: vi.fn(async () => ({ ok: false as const, errors: { maxVolume: "Expected a whole number from 1 to 100" } })) });
    expect(await handleConfirm({ token: sign("update_settings", settingsArgs), user }, deps)).toEqual({
      status: 400,
      body: { ok: false, error: "invalid", message: "maxVolume: Expected a whole number from 1 to 100" },
    });
  });

  it("never answers 200 for a command the bot did not pick up (final review A)", async () => {
    const deps = depsWith({ runCommand: vi.fn(async () => ({ ok: true, status: 200, message: "Command queued", queued: true, commandId: "c1" })) });
    const response = await handleConfirm({ token: sign("player", { guildId: G, command: "stop" }), user }, deps);
    expect(response).toEqual({
      status: 400,
      body: { ok: false, error: "bot_offline", message: "Bypass did not answer; the command is waiting and may not run." },
    });
    expect(deps.tools.runCommand).toHaveBeenCalledTimes(1);
  });

  it("contains a throwing action and never echoes its error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = depsWith({ applySettings: vi.fn(async () => Promise.reject(new Error("mongo down at 10.0.0.5"))) });
    const response = await handleConfirm({ token: sign("update_settings", settingsArgs), user }, deps);
    expect(response).toMatchObject({ status: 400, body: { ok: false, error: "failed" } });
    expect(JSON.stringify(response)).not.toContain("mongo");
    expect(warn).toHaveBeenCalled();
  });

  it("runs the action as the member who confirmed it", async () => {
    const deps = depsWith({ collections: { get: vi.fn(async () => ({ id: C, name: "Gym", tracks: [] })) } });
    expect(await handleConfirm({ token: sign("delete_playlist", { collectionId: C }), user }, deps)).toMatchObject({ status: 200, body: { ok: true } });
    expect(deps.tools.collections.get).toHaveBeenCalledWith(U, C);
    expect(deps.tools.collections.remove).toHaveBeenCalledWith(U, C);
  });
});
