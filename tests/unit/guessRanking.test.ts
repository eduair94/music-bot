import { beforeEach, describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({
  bulkWrite: vi.fn(async () => ({})),
  findOne: vi.fn(),
  countDocuments: vi.fn()
}));
vi.mock("../../models/GuessScore", () => ({ GuessScore: model }));

import { periodKey, rankOf, recordGame } from "../../services/guessRanking";

/** A mongoose-style query whose .lean() resolves to `value`. */
const query = (value: unknown) => ({ lean: async () => value });

beforeEach(() => {
  model.bulkWrite.mockClear();
  model.findOne.mockReset();
  model.countDocuments.mockReset();
});

describe("periodKey", () => {
  it("maps month to the UTC month and all to all", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    expect(periodKey("month", now)).toBe("2026-12");
    expect(periodKey("all", now)).toBe("all");
  });
});

describe("recordGame", () => {
  it("adds every player's game to the month and all-time rows in one write", async () => {
    const updates = [
      { userId: "a", points: 180, correct: 2, games: 1 as const, wins: 1 as const },
      { userId: "b", points: 90, correct: 1, games: 1 as const, wins: 0 as const }
    ];
    await recordGame("g", updates, new Date("2026-12-06T10:00:00Z"));
    expect(model.bulkWrite).toHaveBeenCalledTimes(1);
    const ops = (model.bulkWrite.mock.calls[0] as unknown as [any[]])[0];
    expect(ops).toHaveLength(4);
    const filters = ops.map((op) => op.updateOne.filter);
    expect(filters).toContainEqual({ guildId: "g", period: "2026-12", userId: "a" });
    expect(filters).toContainEqual({ guildId: "g", period: "all", userId: "a" });
    expect(filters).toContainEqual({ guildId: "g", period: "all", userId: "b" });
    for (const op of ops) expect(op.updateOne.upsert).toBe(true);
    const a = ops.find((op) => op.updateOne.filter.userId === "a").updateOne.update;
    expect(a.$inc).toEqual({ points: 180, correct: 2, games: 1, wins: 1 });
  });

  it("writes nothing when nobody scored", async () => {
    await recordGame("g", []);
    expect(model.bulkWrite).not.toHaveBeenCalled();
  });
});

describe("rankOf", () => {
  it("is null for a player with no row", async () => {
    model.findOne.mockReturnValue(query(null));
    expect(await rankOf("g", "month", "x")).toBeNull();
  });

  it("is one more than the players ranked above", async () => {
    model.findOne.mockReturnValue(query({ userId: "a", points: 90, correct: 1, games: 2, wins: 0 }));
    model.countDocuments.mockResolvedValue(2);
    expect(await rankOf("g", "all", "a")).toEqual({ userId: "a", points: 90, correct: 1, games: 2, wins: 0, rank: 3 });
    const filter = model.countDocuments.mock.calls[0][0];
    expect(filter).toMatchObject({ guildId: "g", period: "all" });
    expect(filter.$or).toEqual([{ points: { $gt: 90 } }, { points: 90, correct: { $gt: 1 } }]);
  });
});
