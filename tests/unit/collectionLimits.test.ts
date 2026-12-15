import { beforeEach, describe, expect, it, vi } from "vitest";

const premium = vi.hoisted(() => ({ has: vi.fn(async () => false) }));
const counts = vi.hoisted(() => ({ n: 0 }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: premium.has }));
vi.mock("../../services/collection", () => ({
  MAX_COLLECTIONS_PER_USER: 50,
  FOUNDER_MAX_COLLECTIONS: 500,
  MAX_COLLECTION_TRACKS: 1000,
  collectionService: { getCollectionCount: vi.fn(async () => counts.n) }
}));

import { FOUNDER_MAX_COLLECTIONS } from "../../services/collection";
import { collectionLimitFor, collectionLimitRefusal } from "../../services/collectionLimits";

beforeEach(() => {
  premium.has.mockResolvedValue(false);
  counts.n = 0;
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
    expect(text).toContain("50");
    expect(text).toContain("500");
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
});
