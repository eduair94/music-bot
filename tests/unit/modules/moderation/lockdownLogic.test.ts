import { describe, expect, it } from "vitest";
import { lockdownActive, lockdownPayload } from "../../../../modules/moderation/services/lockdownLogic";

const NOW = Date.parse("2026-12-17T12:00:00.000Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe("lockdownPayload", () => {
  it("pauses invites and DMs until the end, in Discord's snake_case ISO shape", () => {
    expect(lockdownPayload({ on: true, target: "both", durationMs: 2 * HOUR, now: NOW, current: null })).toEqual({
      invites_disabled_until: iso(NOW + 2 * HOUR),
      dms_disabled_until: iso(NOW + 2 * HOUR)
    });
  });

  it("never asks for more than Discord's 24 hours", () => {
    const body = lockdownPayload({ on: true, target: "both", durationMs: 48 * HOUR, now: NOW, current: null });
    expect(body.invites_disabled_until).toBe(iso(NOW + 24 * HOUR));
  });

  it("keeps the pause it was not asked about", () => {
    const current = { invitesDisabledUntil: null, dmsDisabledUntil: new Date(NOW + 5 * HOUR) };
    expect(lockdownPayload({ on: true, target: "invites", durationMs: HOUR, now: NOW, current })).toEqual({
      invites_disabled_until: iso(NOW + HOUR),
      dms_disabled_until: iso(NOW + 5 * HOUR)
    });
  });

  it("drops a pause that already ended instead of sending a past time", () => {
    const current = { invitesDisabledUntil: new Date(NOW - HOUR), dmsDisabledUntil: null };
    expect(lockdownPayload({ on: true, target: "dms", durationMs: HOUR, now: NOW, current })).toEqual({
      invites_disabled_until: null,
      dms_disabled_until: iso(NOW + HOUR)
    });
  });

  it("lifts with null, only what it was asked to lift", () => {
    const current = { invitesDisabledUntil: new Date(NOW + HOUR), dmsDisabledUntil: new Date(NOW + 2 * HOUR) };
    expect(lockdownPayload({ on: false, target: "both", durationMs: 0, now: NOW, current })).toEqual({
      invites_disabled_until: null,
      dms_disabled_until: null
    });
    expect(lockdownPayload({ on: false, target: "invites", durationMs: 0, now: NOW, current })).toEqual({
      invites_disabled_until: null,
      dms_disabled_until: iso(NOW + 2 * HOUR)
    });
  });
});

describe("lockdownActive", () => {
  it("is true while either pause holds", () => {
    expect(lockdownActive(null, NOW)).toBe(false);
    expect(lockdownActive({ invitesDisabledUntil: new Date(NOW - 1), dmsDisabledUntil: null }, NOW)).toBe(false);
    expect(lockdownActive({ invitesDisabledUntil: null, dmsDisabledUntil: new Date(NOW + 1) }, NOW)).toBe(true);
  });
});
