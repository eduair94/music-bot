import { describe, expect, it } from "vitest";
import {
  FEATURE_FRESH_MS,
  TIP_COOLDOWN_S,
  TIP_MAX_PER_FEATURE,
  TIP_ORDER,
  TIP_PENDING_S,
  TIP_SONG,
  TIP_TTL_MS,
  pickTipFeature,
  sessionCrowd,
  tipCooldownKey,
  tipCountKey,
  tipEligible,
  tipPendingKey
} from "../../services/tips/logic";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-06T12:00:00Z");
const base = { sessionTrack: TIP_SONG, guessGame: false, announceNowPlaying: true, tipsSetting: undefined, sessionPosted: false };

describe("tip constants", () => {
  it("match the spec", () => {
    expect(TIP_SONG).toBe(3);
    expect(TIP_COOLDOWN_S).toBe(3 * 86400);
    expect(TIP_MAX_PER_FEATURE).toBe(2);
    expect(TIP_TTL_MS).toBe(10 * 60 * 1000);
    expect(FEATURE_FRESH_MS).toBe(30 * DAY);
    expect(TIP_PENDING_S).toBe(7 * 86400);
    expect(TIP_ORDER).toEqual(["lyrics", "radio", "guess", "panel"]);
  });

  it("namespaces the Redis keys per server", () => {
    expect(tipCooldownKey("g1")).toBe("tips:cooldown:g1");
    expect(tipCountKey("g1")).toBe("tips:count:g1");
    expect(tipPendingKey("g1", "lyrics")).toBe("tips:pending:g1:lyrics");
  });
});

describe("tipEligible", () => {
  it("fires on the third song of a session only", () => {
    expect(tipEligible({ ...base, sessionTrack: 2 })).toBe(false);
    expect(tipEligible({ ...base, sessionTrack: 3 })).toBe(true);
    expect(tipEligible({ ...base, sessionTrack: 4 })).toBe(false);
  });

  it("stays quiet during a guess game, with announcements off, tips off or after another post", () => {
    expect(tipEligible({ ...base, guessGame: true })).toBe(false);
    expect(tipEligible({ ...base, announceNowPlaying: false })).toBe(false);
    expect(tipEligible({ ...base, tipsSetting: false as boolean | undefined })).toBe(false);
    expect(tipEligible({ ...base, sessionPosted: true })).toBe(false);
  });

  it("treats an unset tips setting as on", () => {
    expect(tipEligible({ ...base, tipsSetting: undefined })).toBe(true);
    expect(tipEligible({ ...base, tipsSetting: true as boolean | undefined })).toBe(true);
  });
});

describe("pickTipFeature", () => {
  it("starts with lyrics when nothing was used", () => {
    expect(pickTipFeature({ lastUsed: {}, shown: {}, now: NOW })).toBe("lyrics");
  });

  it("skips a feature used in the last 30 days", () => {
    expect(pickTipFeature({ lastUsed: { lyrics: NOW - DAY }, shown: {}, now: NOW })).toBe("radio");
  });

  it("offers a feature again once its use is older than 30 days", () => {
    expect(pickTipFeature({ lastUsed: { lyrics: NOW - 31 * DAY }, shown: {}, now: NOW })).toBe("lyrics");
  });

  it("skips a feature already shown twice", () => {
    expect(pickTipFeature({ lastUsed: {}, shown: { lyrics: 2 }, now: NOW })).toBe("radio");
    expect(pickTipFeature({ lastUsed: {}, shown: { lyrics: 1 }, now: NOW })).toBe("lyrics");
  });

  it("returns null when every feature is in recent use", () => {
    const recent = NOW - DAY;
    expect(pickTipFeature({ lastUsed: { lyrics: recent, radio: recent, guess: recent, panel: recent }, shown: {}, now: NOW })).toBeNull();
  });
});

describe("party tip for a crowd", () => {
  it("is never picked for one member's session", () => {
    expect(pickTipFeature({ lastUsed: {}, shown: {}, now: NOW, crowd: false })).toBe("lyrics");
    const others = { lyrics: NOW, radio: NOW, guess: NOW, panel: NOW };
    expect(pickTipFeature({ lastUsed: others, shown: {}, now: NOW, crowd: false })).toBeNull();
    expect(pickTipFeature({ lastUsed: others, shown: {}, now: NOW })).toBeNull();
  });

  it("comes first when two or more members are picking songs", () => {
    expect(pickTipFeature({ lastUsed: {}, shown: {}, now: NOW, crowd: true })).toBe("party");
  });

  it("follows the same freshness and repeat rules as the others", () => {
    expect(pickTipFeature({ lastUsed: { party: NOW - DAY }, shown: {}, now: NOW, crowd: true })).toBe("lyrics");
    expect(pickTipFeature({ lastUsed: {}, shown: { party: 2 }, now: NOW, crowd: true })).toBe("lyrics");
  });

  it("counts distinct human requesters", () => {
    const user = (id: string, bot = false) => ({ requestedBy: { id, bot } });
    expect(sessionCrowd([user("a"), user("a"), user("a")])).toBe(false);
    expect(sessionCrowd([user("a"), user("b")])).toBe(true);
    expect(sessionCrowd([user("a"), user("bot", true)])).toBe(false);
    expect(sessionCrowd([user("a"), { requestedBy: null }, null, undefined])).toBe(false);
  });
});
