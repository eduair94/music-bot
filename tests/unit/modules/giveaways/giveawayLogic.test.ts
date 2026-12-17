import { describe, expect, it } from "vitest";
import {
  accountAgeDays,
  entriesFor,
  entryRefusal,
  MAX_BOOSTER_BONUS,
  MAX_DURATION_MS,
  parseDuration,
  parseGiveawayRef,
  pickWinners
} from "../../../../modules/giveaways/services/giveawayLogic";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("parseDuration", () => {
  it("reads single units, compound spans, words and decimals", () => {
    expect(parseDuration("30m")).toBe(30 * MIN);
    expect(parseDuration("2h")).toBe(2 * HOUR);
    expect(parseDuration("1d12h")).toBe(DAY + 12 * HOUR);
    expect(parseDuration("1 day 6 hours")).toBe(DAY + 6 * HOUR);
    expect(parseDuration("1w")).toBe(7 * DAY);
    expect(parseDuration("1.5h")).toBe(90 * MIN);
    expect(parseDuration(" 2H, 30M ")).toBe(2 * HOUR + 30 * MIN);
  });

  it("takes a bare number as minutes", () => {
    expect(parseDuration("45")).toBe(45 * MIN);
  });

  it("refuses anything it can't read in full", () => {
    for (const input of ["", "soon", "2 fortnights", "2h then", "h", "-5m", "1d!"]) expect(parseDuration(input), input).toBeNull();
  });

  it("keeps to 1 minute .. 30 days", () => {
    expect(parseDuration("30s")).toBeNull();
    expect(parseDuration("1m")).toBe(MIN);
    expect(parseDuration("30d")).toBe(MAX_DURATION_MS);
    expect(parseDuration("31d")).toBeNull();
  });
});

describe("entryRefusal", () => {
  const now = Date.UTC(2026, 11, 17);
  const person = { isBot: false, roleIds: ["r1"], accountCreatedAt: now - 400 * DAY };
  const open = { requiredRoleId: null, minAccountAgeDays: 0 };

  it("lets anyone in when there are no rules", () => {
    expect(entryRefusal(person, open, now)).toBeNull();
  });

  it("refuses bots", () => {
    expect(entryRefusal({ ...person, isBot: true }, open, now)).toBe("bot");
  });

  it("asks for the required role", () => {
    expect(entryRefusal(person, { ...open, requiredRoleId: "r2" }, now)).toBe("role");
    expect(entryRefusal(person, { ...open, requiredRoleId: "r1" }, now)).toBeNull();
  });

  it("asks for a minimum account age, in whole days", () => {
    expect(entryRefusal(person, { ...open, minAccountAgeDays: 401 }, now)).toBe("accountAge");
    expect(entryRefusal(person, { ...open, minAccountAgeDays: 400 }, now)).toBeNull();
    expect(accountAgeDays(now - 2.9 * DAY, now)).toBe(2);
  });
});

describe("entriesFor", () => {
  it("gives one entry, plus the bonus for boosters only", () => {
    expect(entriesFor(false, 3)).toBe(1);
    expect(entriesFor(true, 3)).toBe(4);
    expect(entriesFor(true, 0)).toBe(1);
  });

  it("caps the bonus", () => {
    expect(entriesFor(true, 999)).toBe(1 + MAX_BOOSTER_BONUS);
    expect(entriesFor(true, -2)).toBe(1);
  });
});

describe("pickWinners", () => {
  /** A scripted random source: returns the given tickets in order. */
  const scripted = (...tickets: number[]) => {
    const queue = [...tickets];
    return (max: number) => {
      const next = queue.shift() ?? 0;
      if (next >= max) throw new Error(`ticket ${next} out of range ${max}`);
      return next;
    };
  };

  it("draws different winners, never more than asked or than there are entrants", () => {
    const entrants = ["a", "b", "c"].map((userId) => ({ userId, entries: 1 }));
    const winners = pickWinners(entrants, 2);
    expect(winners).toHaveLength(2);
    expect(new Set(winners).size).toBe(2);
    expect(pickWinners(entrants, 10).sort()).toEqual(["a", "b", "c"]);
    expect(pickWinners([], 3)).toEqual([]);
  });

  it("weighs each entrant by their entries", () => {
    const entrants = [
      { userId: "a", entries: 1 },
      { userId: "b", entries: 3 }
    ];
    // Tickets 0 → a; 1, 2, 3 → b.
    expect(pickWinners(entrants, 1, new Set(), scripted(0))).toEqual(["a"]);
    expect(pickWinners(entrants, 1, new Set(), scripted(1))).toEqual(["b"]);
    expect(pickWinners(entrants, 1, new Set(), scripted(3))).toEqual(["b"]);
  });

  it("removes a winner from the pool before the next pick", () => {
    const entrants = [
      { userId: "a", entries: 5 },
      { userId: "b", entries: 1 }
    ];
    // First pick ticket 0 → a (total 6); then only b is left (total 1).
    expect(pickWinners(entrants, 2, new Set(), scripted(0, 0))).toEqual(["a", "b"]);
  });

  it("skips excluded members (earlier winners) and duplicate rows", () => {
    const entrants = [
      { userId: "a", entries: 1 },
      { userId: "a", entries: 1 },
      { userId: "b", entries: 1 }
    ];
    expect(pickWinners(entrants, 2, new Set(["b"]))).toEqual(["a"]);
  });

  it("is fair over many draws (crypto source)", () => {
    const entrants = [
      { userId: "a", entries: 1 },
      { userId: "b", entries: 3 }
    ];
    let b = 0;
    const draws = 4000;
    for (let i = 0; i < draws; i++) if (pickWinners(entrants, 1)[0] === "b") b++;
    // Expected 75 %; 4000 draws keep it well within ±5 %.
    expect(b / draws).toBeGreaterThan(0.7);
    expect(b / draws).toBeLessThan(0.8);
  });
});

describe("parseGiveawayRef", () => {
  it("reads the autocomplete id, a message id or a message link", () => {
    expect(parseGiveawayRef("65A1B2C3D4E5F60718293A4B")).toEqual({ kind: "id", id: "65a1b2c3d4e5f60718293a4b" });
    expect(parseGiveawayRef("1234567890123456789")).toEqual({ kind: "message", messageId: "1234567890123456789" });
    expect(parseGiveawayRef("https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333")).toEqual({
      kind: "message",
      messageId: "333333333333333333"
    });
  });

  it("refuses anything else", () => {
    expect(parseGiveawayRef("my prize")).toBeNull();
  });
});
