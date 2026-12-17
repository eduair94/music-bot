import { describe, expect, it } from "vitest";
import { diffInviteUses, usedUpOnDelete, type InviteState } from "../../../../modules/invites/services/inviteLogic";

const T0 = 1_700_000_000_000;

function invite(code: string, inviterId: string | null, uses: number, extra: Partial<InviteState> = {}): InviteState {
  return { code, inviterId, uses, maxUses: 0, expiresAt: null, createdAt: T0 - 86_400_000, ...extra };
}

describe("diffInviteUses", () => {
  it("credits nothing on the baseline snapshot", () => {
    const next = [invite("a", "alice", 40), invite("b", "bob", 3)];
    const { gains, snapshot } = diffInviteUses([], next, null);
    expect(gains.size).toBe(0);
    expect(snapshot).toEqual(next);
  });

  it("credits the uses a known code gained, summed per inviter", () => {
    const prev = [invite("a", "alice", 40), invite("a2", "alice", 1), invite("b", "bob", 3)];
    const next = [invite("a", "alice", 42), invite("a2", "alice", 2), invite("b", "bob", 3)];
    expect(diffInviteUses(prev, next, T0).gains).toEqual(new Map([["alice", 3]]));
  });

  it("credits every use of a code made since the last snapshot", () => {
    const next = [invite("new", "carol", 2, { createdAt: T0 + 60_000 })];
    expect(diffInviteUses([], next, T0).gains).toEqual(new Map([["carol", 2]]));
  });

  it("credits nothing for a code it didn't know that existed before the last snapshot", () => {
    const next = [invite("old", "dave", 9, { createdAt: T0 - 1 }), invite("unknown", "erin", 4, { createdAt: null })];
    expect(diffInviteUses([], next, T0).gains.size).toBe(0);
  });

  it("never credits the vanity URL, nor a count that went down", () => {
    const prev = [invite("vanity", null, 10), invite("a", "alice", 5)];
    const next = [invite("vanity", null, 15), invite("a", "alice", 4)];
    expect(diffInviteUses(prev, next, T0).gains.size).toBe(0);
  });

  it("drops deleted codes from the snapshot", () => {
    const prev = [invite("gone", "alice", 1), invite("a", "alice", 1)];
    const { snapshot } = diffInviteUses(prev, [invite("a", "alice", 1)], T0);
    expect(snapshot.map((i) => i.code)).toEqual(["a"]);
  });
});

describe("usedUpOnDelete", () => {
  it("credits a limited invite deleted with one use left", () => {
    expect(usedUpOnDelete(invite("x", "alice", 0, { maxUses: 1 }), T0)).toBe(true);
    expect(usedUpOnDelete(invite("x", "alice", 4, { maxUses: 5, expiresAt: T0 + 1 }), T0)).toBe(true);
  });

  it("does not for unlimited, expired, unknown or ownerless invites, or with uses to spare", () => {
    expect(usedUpOnDelete(invite("x", "alice", 3), T0)).toBe(false);
    expect(usedUpOnDelete(invite("x", "alice", 0, { maxUses: 1, expiresAt: T0 }), T0)).toBe(false);
    expect(usedUpOnDelete(null, T0)).toBe(false);
    expect(usedUpOnDelete(invite("x", null, 0, { maxUses: 1 }), T0)).toBe(false);
    expect(usedUpOnDelete(invite("x", "alice", 1, { maxUses: 5 }), T0)).toBe(false);
  });
});
