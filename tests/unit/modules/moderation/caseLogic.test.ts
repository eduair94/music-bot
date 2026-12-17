import { describe, expect, it } from "vitest";
import {
  ACTION_ACCENT,
  ACTION_EMOJI,
  auditReason,
  CASE_ACTIONS,
  clampPage,
  counterUpdate,
  countsAsWarning,
  parseCaseNumber,
  tempBanDue
} from "../../../../modules/moderation/services/caseLogic";
import { type CounterStore, nextCaseNumber } from "../../../../modules/moderation/services/cases";
import { parseUserReference } from "../../../../modules/moderation/services/unbanLookup";

/** Applies $inc the way Mongo does: one document per server, each update atomic. */
function memoryCounter() {
  const seqs = new Map<string, number>();
  const calls: unknown[] = [];
  const store: CounterStore = {
    findOneAndUpdate(filter, update, options) {
      calls.push({ filter, update, options });
      return {
        // Resolve on a later tick, so concurrent callers really interleave.
        lean: () =>
          new Promise((resolve) =>
            setTimeout(() => {
              const seq = (seqs.get(filter._id) ?? 0) + update.$inc.seq;
              seqs.set(filter._id, seq);
              resolve({ seq });
            }, Math.random() * 5)
          )
      };
    }
  };
  return { store, calls };
}

describe("case numbers", () => {
  it("increments one counter per server atomically, creating it on first use", () => {
    expect(counterUpdate("g1")).toEqual({
      filter: { _id: "g1" },
      update: { $inc: { seq: 1 } },
      options: { upsert: true, returnDocument: "after" }
    });
  });

  it("starts each server at #1 and never repeats a number under concurrent actions", async () => {
    const { store, calls } = memoryCounter();
    const numbers = await Promise.all(Array.from({ length: 20 }, () => nextCaseNumber("g1", store)));
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await nextCaseNumber("g2", store)).toBe(1);
    expect(calls[0]).toEqual(counterUpdate("g1"));
  });

  it("fails loudly instead of inventing a number", async () => {
    const broken: CounterStore = { findOneAndUpdate: () => ({ lean: async () => null }) };
    await expect(nextCaseNumber("g1", broken)).rejects.toThrow(/case counter/);
  });

  it("reads a case number as typed", () => {
    expect(parseCaseNumber("#12")).toBe(12);
    expect(parseCaseNumber(" 7 ")).toBe(7);
    expect(parseCaseNumber(3)).toBe(3);
    for (const bad of ["0", "-1", "1.5", "abc", "", null, "#"]) expect(parseCaseNumber(bad)).toBeNull();
  });
});

describe("case rules", () => {
  it("counts only warnings that were not voided", () => {
    expect(countsAsWarning({ action: "warn" })).toBe(true);
    expect(countsAsWarning({ action: "warn", voided: true })).toBe(false);
    expect(countsAsWarning({ action: "timeout" })).toBe(false);
  });

  it("names the moderator in the audit-log reason, within Discord's 512 characters", () => {
    expect(auditReason("alice", "spam")).toBe("alice: spam");
    expect(auditReason("alice", null)).toBe("alice");
    expect(auditReason("alice", "x".repeat(600))).toHaveLength(512);
  });

  it("keeps the page inside the list", () => {
    expect(clampPage(0, 0)).toBe(0);
    expect(clampPage(5, 20, 8)).toBe(2);
    expect(clampPage(-1, 20, 8)).toBe(0);
    expect(clampPage(Number.NaN, 20, 8)).toBe(0);
  });

  it("lifts a temporary ban only when it is pending and due", () => {
    const now = Date.now();
    expect(tempBanDue({ pending: true, expiresAt: new Date(now - 1) }, now)).toBe(true);
    expect(tempBanDue({ pending: true, expiresAt: new Date(now + 1000) }, now)).toBe(false);
    expect(tempBanDue({ pending: false, expiresAt: new Date(now - 1) }, now)).toBe(false);
    expect(tempBanDue({ pending: true, expiresAt: null }, now)).toBe(false);
  });

  it("has an emoji and an accent for every action", () => {
    for (const action of CASE_ACTIONS) {
      expect(ACTION_EMOJI[action]).toBeTruthy();
      expect(ACTION_ACCENT[action]).toBeTypeOf("number");
    }
  });
});

describe("parseUserReference", () => {
  it("reads IDs, mentions and autocomplete labels", () => {
    expect(parseUserReference("123456789012345678")).toBe("123456789012345678");
    expect(parseUserReference("<@123456789012345678>")).toBe("123456789012345678");
    expect(parseUserReference("<@!123456789012345678>")).toBe("123456789012345678");
    expect(parseUserReference("Alice · alice (123456789012345678)")).toBe("123456789012345678");
    expect(parseUserReference("alice")).toBeNull();
    expect(parseUserReference("12345")).toBeNull();
  });
});
