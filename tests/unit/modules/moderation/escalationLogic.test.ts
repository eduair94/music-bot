import { describe, expect, it } from "vitest";
import {
  DEFAULT_ESCALATION,
  escalationFor,
  formatEscalation,
  MAX_RULES,
  parseEscalation
} from "../../../../modules/moderation/services/escalationLogic";

const HOUR = 3_600_000;

describe("escalationFor", () => {
  it("times out at 3 warnings and kicks at 5 by default", () => {
    expect(escalationFor(DEFAULT_ESCALATION, 3)).toEqual({ warnings: 3, action: "timeout", durationMs: HOUR });
    expect(escalationFor(DEFAULT_ESCALATION, 5)).toEqual({ warnings: 5, action: "kick" });
  });

  it("fires only at the exact count, so the 4th warning does not repeat the timeout", () => {
    for (const count of [0, 1, 2, 4, 6, 10]) expect(escalationFor(DEFAULT_ESCALATION, count)).toBeNull();
  });

  it("does nothing without rules", () => {
    expect(escalationFor([], 3)).toBeNull();
  });
});

describe("parseEscalation", () => {
  it("reads the documented form, sorted by count", () => {
    const parsed = parseEscalation("5 kick, 3 timeout 1h, 7 ban 7d");
    expect(parsed).toEqual({
      ok: true,
      rules: [
        { warnings: 3, action: "timeout", durationMs: HOUR },
        { warnings: 5, action: "kick" },
        { warnings: 7, action: "ban", durationMs: 7 * 24 * HOUR }
      ]
    });
  });

  it("accepts other separators, 'warnings' and 'mute'", () => {
    expect(parseEscalation("3=timeout:2h; 6 warnings ban")).toEqual({
      ok: true,
      rules: [
        { warnings: 3, action: "timeout", durationMs: 2 * HOUR },
        { warnings: 6, action: "ban" }
      ]
    });
    expect(parseEscalation("2 mute 30m")).toEqual({ ok: true, rules: [{ warnings: 2, action: "timeout", durationMs: 30 * 60_000 }] });
  });

  it("says which entry is wrong and why", () => {
    expect(parseEscalation("three kick")).toEqual({ ok: false, error: "syntax", entry: "three kick" });
    expect(parseEscalation("0 kick")).toMatchObject({ ok: false, error: "count" });
    expect(parseEscalation("51 kick")).toMatchObject({ ok: false, error: "count" });
    expect(parseEscalation("3 shout")).toMatchObject({ ok: false, error: "action" });
    expect(parseEscalation("3 timeout")).toMatchObject({ ok: false, error: "duration", entry: "3 timeout" });
    expect(parseEscalation("3 timeout 30d")).toMatchObject({ ok: false, error: "duration" });
    expect(parseEscalation("3 kick 1h")).toMatchObject({ ok: false, error: "duration" });
    expect(parseEscalation("3 ban forever")).toMatchObject({ ok: false, error: "duration" });
    expect(parseEscalation("3 kick, 3 ban")).toMatchObject({ ok: false, error: "duplicate", entry: "3 ban" });
  });

  it("caps the number of rules", () => {
    const many = Array.from({ length: MAX_RULES + 1 }, (_, i) => `${i + 1} kick`).join(", ");
    expect(parseEscalation(many)).toMatchObject({ ok: false, error: "tooMany" });
  });

  it("gives no rules for empty text", () => {
    expect(parseEscalation("  ")).toEqual({ ok: true, rules: [] });
  });
});

describe("formatEscalation", () => {
  it("writes rules back in the form parseEscalation reads", () => {
    const text = formatEscalation(DEFAULT_ESCALATION);
    expect(text).toBe("3 timeout 1h, 5 kick");
    expect(parseEscalation(text)).toEqual({ ok: true, rules: DEFAULT_ESCALATION });
    const custom = parseEscalation("2 timeout 1h30m, 4 ban 3d");
    expect(custom.ok && parseEscalation(formatEscalation(custom.rules))).toEqual(custom);
  });
});
