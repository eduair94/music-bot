import { beforeEach, describe, expect, it, vi } from "vitest";

const premium = vi.hoisted(() => ({ has: vi.fn(async () => false) }));
const counts = vi.hoisted(() => ({ n: 0 }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: premium.has }));
vi.mock("../../services/collection", () => ({
  collectionService: { getCollectionCount: vi.fn(async () => counts.n) }
}));

import { FOUNDER_MAX_COLLECTIONS, collectionLimit } from "../../shared/collectionLimits";
import { collectionLimitFor, collectionLimitRefusal } from "../../services/collectionLimits";

beforeEach(() => {
  premium.has.mockResolvedValue(false);
  counts.n = 0;
});

describe("collectionLimit (shared with the dashboard)", () => {
  it("is 50, or 500 with the more_playlists perk", () => {
    expect(collectionLimit(false)).toBe(50);
    expect(collectionLimit(true)).toBe(500);
  });
});

describe("collection limits", () => {
  it("lets a Founder keep ten times the free number of playlists, still bounded", async () => {
    expect(await collectionLimitFor("u1")).toBe(50);
    premium.has.mockResolvedValue(true);
    expect(await collectionLimitFor("u1")).toBe(FOUNDER_MAX_COLLECTIONS);
    expect(FOUNDER_MAX_COLLECTIONS).toBe(500);
    expect(premium.has).toHaveBeenCalledWith("u1", "more_playlists");
  });

  it("allows another collection below the limit", async () => {
    counts.n = 49;
    expect(await collectionLimitRefusal("u1", "u1")).toBeNull();
  });

  it("refuses at the limit with the number, and names the Founder limit to someone without it", async () => {
    counts.n = 50;
    const text = await collectionLimitRefusal("u1", "u1");
    expect(text).toBe("You have 50 collections; without Founder you can keep up to 50. Founders can save up to 500.");
  });

  it("a Founder at their own limit is not told to become one", async () => {
    premium.has.mockResolvedValue(true);
    counts.n = 500;
    const text = await collectionLimitRefusal("u1", "u1");
    expect(text).toContain("500");
    expect(text).not.toMatch(/Founder/);
  });

  it("server playlists count per server, with the server wording, by who creates them", async () => {
    counts.n = 50;
    const text = await collectionLimitRefusal("guild:1", "dj");
    expect(text).toMatch(/server/i);
    premium.has.mockResolvedValue(true);
    expect(await collectionLimitRefusal("guild:1", "dj")).toBeNull();
  });

  it("says how many a server has when a Founder took it past what others can create", async () => {
    counts.n = 120;
    expect(await collectionLimitRefusal("guild:1", "dj")).toBe(
      "This server has 120 playlists; members without Founder can create up to 50. Founders can save up to 500."
    );
  });

  it("names the hard ceiling once a Founder reaches it", async () => {
    premium.has.mockResolvedValue(true);
    counts.n = 500;
    expect(await collectionLimitRefusal("guild:1", "dj")).toBe("This server has reached the maximum number of playlists (500). Delete one first.");
  });
});
