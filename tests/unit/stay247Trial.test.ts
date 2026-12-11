import { describe, expect, it } from "vitest";
import { enabledInTrial, STAY247_TRIAL_MS, trialOf } from "../../services/growth/stay247Trial";

const joinedAt = new Date("2026-12-11T12:00:00Z");
const hour = 3_600_000;

describe("24/7 first-day trial", () => {
  it("lasts 24 hours from the bot's first join", () => {
    expect(trialOf({ joinedAt, rejoins: 0 }, +joinedAt + 23 * hour)).toEqual({ endsAt: new Date(+joinedAt + STAY247_TRIAL_MS), active: true });
    expect(trialOf({ joinedAt, rejoins: 0 }, +joinedAt + 24 * hour)?.active).toBe(false);
  });

  it("is not renewed by removing and re-adding the bot", () => {
    expect(trialOf({ joinedAt, rejoins: 1 }, +joinedAt + hour)).toBeNull();
  });

  it("is not given to a server with no acquisition record", () => {
    expect(trialOf(null)).toBeNull();
    expect(trialOf({ joinedAt: null, rejoins: 0 })).toBeNull();
  });

  it("names the trial in the off notice only when 24/7 was turned on during it", () => {
    const trial = trialOf({ joinedAt, rejoins: 0 }, +joinedAt + 30 * hour);
    expect(enabledInTrial(trial, new Date(+joinedAt + 2 * hour))).toBe(true);
    // An old server whose Founder lapsed: 24/7 was turned on long after its first day.
    expect(enabledInTrial(trial, new Date(+joinedAt + 40 * hour))).toBe(false);
    expect(enabledInTrial(trial, null)).toBe(false);
    expect(enabledInTrial(null, new Date(+joinedAt + hour))).toBe(false);
  });
});
