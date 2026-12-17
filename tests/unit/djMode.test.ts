import { describe, expect, it } from "vitest";
import {
  addDjRole,
  asDjOnly,
  DJ_GROUPS,
  djModeState,
  djUsers,
  grantDj,
  removeDjRole,
  revokeDj,
  setDjExemptions,
  setDjMode
} from "../../shared/djMode";
import { createDefaultConfig, evaluate, PERMISSION_LIMITS, type PermissionConfig } from "../../shared/permissions";

const USER = "111111111111111111";
const OTHER = "222222222222222222";
const ROLE = "333333333333333333";
const member = (id: string, roleIds: string[] = [], isAdmin = false) => ({ id, roleIds, isAdmin });

function ok(change: ReturnType<typeof grantDj>): PermissionConfig {
  if (!change.ok) throw new Error(`expected a change, got ${change.reason}`);
  return change.config;
}

describe("DJ-only mode", () => {
  it("limits every destructive control to DJs and leaves adding songs and lyrics open", () => {
    const on = setDjMode(createDefaultConfig(), true);
    expect(djModeState(on)).toBe("on");
    for (const group of ["skip", "queue", "volume", "effects", "loop_autoplay", "stop_leave", "playback"] as const) {
      expect(on.groups[group].mode).toBe("dj");
    }
    expect(on.groups.play.mode).toBe("everyone");
    expect(on.groups.lyrics_view.mode).toBe("everyone");
    expect(on.groups.settings.mode).toBe("admins");
  });

  it("keeps the usual ways through: admins, the requester's own song, alone with the bot", () => {
    const on = setDjMode(createDefaultConfig(), true);
    expect(evaluate(on, member(USER), "skip").ok).toBe(false);
    expect(evaluate(on, member(USER, [], true), "skip").ok).toBe(true);
    expect(evaluate(on, member(USER), "skip", { isRequester: true }).ok).toBe(true);
    expect(evaluate(on, member(USER), "volume", { isRequester: true }).ok).toBe(false);
    expect(evaluate(on, member(USER), "volume", { aloneWithBot: true }).ok).toBe(true);
  });

  it("turns off back to everyone, and leaves admin-only controls admin-only when turned on", () => {
    const base = createDefaultConfig();
    base.groups.stop_leave.mode = "admins";
    const on = setDjMode(base, true);
    expect(on.groups.stop_leave.mode).toBe("admins");
    expect(djModeState(on)).toBe("on");
    const off = setDjMode(on, false);
    expect(djModeState(off)).toBe("off");
    expect(DJ_GROUPS.every((group) => off.groups[group].mode === "everyone")).toBe(true);
  });

  it("reports a group-by-group setup as mixed", () => {
    const config = createDefaultConfig();
    config.groups.skip.mode = "dj";
    expect(djModeState(config)).toBe("mixed");
  });

  it("never changes the configuration it was given", () => {
    const base = createDefaultConfig();
    const before = JSON.stringify(base);
    setDjMode(base, true);
    grantDj(base, USER);
    addDjRole(base, ROLE);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe("DJs by name", () => {
  it("gives DJ on every DJ control, and the member passes in DJ-only mode", () => {
    const config = ok(grantDj(setDjMode(createDefaultConfig(), true), USER));
    expect(djUsers(config)).toEqual([USER]);
    for (const group of DJ_GROUPS) expect(evaluate(config, member(USER), group).ok).toBe(true);
    expect(evaluate(config, member(OTHER), "skip").ok).toBe(false);
  });

  it("lifts a deny on the DJ controls when giving DJ", () => {
    const base = createDefaultConfig();
    base.groups.volume.denyUsers = [USER];
    const config = ok(grantDj(base, USER));
    expect(config.groups.volume.denyUsers).toEqual([]);
  });

  it("only counts members allowed on every DJ control", () => {
    const base = createDefaultConfig();
    base.groups.skip.allowUsers = [USER];
    expect(djUsers(base)).toEqual([]);
  });

  it("refuses a second give, and a take of someone who is no DJ", () => {
    const config = ok(grantDj(createDefaultConfig(), USER));
    expect(grantDj(config, USER)).toEqual({ ok: false, reason: "already" });
    expect(revokeDj(createDefaultConfig(), USER)).toEqual({ ok: false, reason: "notDj" });
  });

  it("takes DJ from every control", () => {
    const config = ok(revokeDj(ok(grantDj(createDefaultConfig(), USER)), USER));
    expect(DJ_GROUPS.some((group) => config.groups[group].allowUsers.includes(USER))).toBe(false);
  });

  it("stops at the allow-list limit", () => {
    const base = createDefaultConfig();
    base.groups.skip.allowUsers = Array.from({ length: PERMISSION_LIMITS.list }, (_, i) => String(10n ** 17n + BigInt(i)));
    expect(grantDj(base, USER)).toEqual({ ok: false, reason: "full" });
  });
});

describe("DJ roles", () => {
  it("adds and removes a DJ role", () => {
    const added = ok(addDjRole(createDefaultConfig(), ROLE));
    expect(added.djRoles).toEqual([ROLE]);
    expect(evaluate(setDjMode(added, true), member(USER, [ROLE]), "skip").ok).toBe(true);
    expect(addDjRole(added, ROLE)).toEqual({ ok: false, reason: "already" });
    expect(ok(removeDjRole(added, ROLE)).djRoles).toEqual([]);
    expect(removeDjRole(createDefaultConfig(), ROLE)).toEqual({ ok: false, reason: "notDj" });
  });
});

describe("asDjOnly (is this member a DJ, whatever the mode?)", () => {
  it("asks for DJ powers even where everyone may skip", () => {
    const config = createDefaultConfig();
    expect(evaluate(config, member(USER), "skip").ok).toBe(true);
    expect(evaluate(asDjOnly(config, "skip"), member(USER), "skip").ok).toBe(false);
    expect(evaluate(asDjOnly(config, "skip"), member(USER, [], true), "skip").ok).toBe(true);
    const withRole = ok(addDjRole(config, ROLE));
    expect(evaluate(asDjOnly(withRole, "skip"), member(USER, [ROLE]), "skip").ok).toBe(true);
  });

  it("leaves an admin-only control admin-only", () => {
    const config = createDefaultConfig();
    config.groups.skip.mode = "admins";
    expect(asDjOnly(config, "skip").groups.skip.mode).toBe("admins");
  });
});

describe("ways through DJ-only mode", () => {
  it("switches each way on its own and leaves the others as they were", () => {
    const base = createDefaultConfig();
    const next = ok(setDjExemptions(base, { aloneIsDj: false }));
    expect(next.options.aloneIsDj).toBe(false);
    expect(next.options.requesterCanSkipOwn).toBe(base.options.requesterCanSkipOwn);
    expect(next.options.voteSkip).toEqual(base.options.voteSkip);
    expect(base.options.aloneIsDj).toBe(true);
  });

  it("turns votes off and sets their share, kept between 1 and 100", () => {
    const off = ok(setDjExemptions(createDefaultConfig(), { voteSkip: false, votePercentage: 75 }));
    expect(off.options.voteSkip).toEqual({ enabled: false, percentage: 75 });
    expect(ok(setDjExemptions(createDefaultConfig(), { votePercentage: 250 })).options.voteSkip.percentage).toBe(100);
    expect(ok(setDjExemptions(createDefaultConfig(), { votePercentage: 0 })).options.voteSkip.percentage).toBe(1);
  });

  it("has nothing to change when every value is already so", () => {
    const base = createDefaultConfig();
    expect(setDjExemptions(base, {})).toEqual({ ok: false, reason: "already" });
    expect(setDjExemptions(base, { requesterCanSkipOwn: base.options.requesterCanSkipOwn })).toEqual({ ok: false, reason: "already" });
  });

  it("a member alone with the bot is no longer a DJ once that way is off", () => {
    const on = setDjMode(createDefaultConfig(), true);
    const closed = ok(setDjExemptions(on, { aloneIsDj: false }));
    expect(evaluate(on, member(USER), "skip", { aloneWithBot: true }).ok).toBe(true);
    expect(evaluate(closed, member(USER), "skip", { aloneWithBot: true }).ok).toBe(false);
  });
});
