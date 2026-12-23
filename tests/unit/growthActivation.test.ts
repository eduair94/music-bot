import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import { buildActivationNudge } from "../../services/growth/activation";
import { clipUrl } from "../../shared/clips";
import {
  ACTIVATION_NUDGE_MAX_AGE_MS,
  ACTIVATION_NUDGE_MIN_AGE_MS,
  activationNudgeEligible,
  activationNudgeWindow
} from "../../services/growth/logic";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const HOUR = 3_600_000;
const row = (hoursAgo: number, extra: Record<string, unknown> = {}) => ({ joinedAt: new Date(NOW - hoursAgo * HOUR), ...extra });

describe("activation nudge", () => {
  it("targets servers that joined 24-72 h ago", () => {
    expect(ACTIVATION_NUDGE_MIN_AGE_MS).toBe(24 * HOUR);
    expect(ACTIVATION_NUDGE_MAX_AGE_MS).toBe(72 * HOUR);
    const { joinedAfter, joinedBefore } = activationNudgeWindow(NOW);
    expect(joinedAfter.getTime()).toBe(NOW - 72 * HOUR);
    expect(joinedBefore.getTime()).toBe(NOW - 24 * HOUR);
  });

  it("nudges a quiet server once, inside the window", () => {
    expect(activationNudgeEligible(row(30), NOW)).toBe(true);
    expect(activationNudgeEligible(row(23), NOW)).toBe(false);
    expect(activationNudgeEligible(row(73), NOW)).toBe(false);
  });

  it("skips servers that played, left, predate tracking or were already nudged", () => {
    expect(activationNudgeEligible(row(30, { firstPlayAt: new Date(NOW - HOUR) }), NOW)).toBe(false);
    expect(activationNudgeEligible(row(30, { leftAt: new Date(NOW - HOUR) }), NOW)).toBe(false);
    expect(activationNudgeEligible(row(30, { backfilled: true }), NOW)).toBe(false);
    expect(activationNudgeEligible(row(30, { activationNudgeAt: new Date(NOW - HOUR) }), NOW)).toBe(false);
  });

  it("ignores rows without a usable join date", () => {
    expect(activationNudgeEligible({ joinedAt: new Date("bad") }, NOW)).toBe(false);
  });
});

describe("buildActivationNudge", () => {
  const json = buildActivationNudge().toJSON() as any;
  const buttons = json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components);
  const text = json.components.filter((c: any) => c.type === 10).map((c: any) => c.content).join("\n");

  it("tells how to start, with real command mentions or plain fallbacks", () => {
    expect(text).toContain(en.growth.activation.title);
    expect(text).toMatch(/\/play/);
    expect(text).toMatch(/\/radio/);
    expect(text).not.toContain("{play}");
  });

  it("offers a genre station in one pick, Quick setup, the command list and the support server", () => {
    expect(buttons.map((b: any) => b.custom_id ?? "link")).toEqual(["radio:station:nudge", "setup:open", "help:open", "link"]);
    expect(buttons[3].url).toMatch(/^https:\/\/discord\.gg\//);
  });
});

describe("activation nudge card", () => {
  it("activation nudge carries the first-song clip", () => {
    const json = buildActivationNudge().toJSON() as any;
    const gallery = json.components.find((c: any) => c.type === 12);
    expect(gallery.items[0].media.url).toBe(clipUrl("first-song"));
    expect((buildActivationNudge(false).toJSON() as any).components.some((c: any) => c.type === 12)).toBe(false);
  });
});
