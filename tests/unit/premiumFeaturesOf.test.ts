import { beforeEach, describe, expect, it, vi } from "vitest";

// One read of a member's perks for several features (a /play needs three):
// one Patreon lookup, and the vote and boost lookups only when they could
// still add something.

const entitlement = vi.hoisted(() => ({ features: [] as string[], reads: 0, voted: false, boosted: false, votes: 0, boosts: 0 }));

vi.mock("../../services/patreon", () => ({
  PatreonService: {
    getInstance: () => ({
      getPremiumFeatures: async () => {
        entitlement.reads++;
        return { features: entitlement.features };
      }
    })
  }
}));
vi.mock("../../services/votes", async (original) => ({
  ...(await original<typeof import("../../services/votes")>()),
  hasActiveVote: async () => (entitlement.votes++, entitlement.voted)
}));
vi.mock("../../services/boosters", async (original) => ({
  ...(await original<typeof import("../../services/boosters")>()),
  isSupportBooster: async () => (entitlement.boosts++, entitlement.boosted)
}));

import { hasPremiumFeature, premiumFeaturesOf } from "../../utils/premiumCheck";

beforeEach(() => {
  Object.assign(entitlement, { features: [], reads: 0, voted: false, boosted: false, votes: 0, boosts: 0 });
});

describe("premiumFeaturesOf", () => {
  it("answers every feature asked from one Patreon read", async () => {
    entitlement.features = ["priority_queue", "longer_songs", "bigger_queue"];
    const perks = await premiumFeaturesOf("u1", ["priority_queue", "longer_songs", "bigger_queue"]);
    expect([...perks].sort()).toEqual(["bigger_queue", "longer_songs", "priority_queue"]);
    expect(entitlement.reads).toBe(1);
    // Nothing left to unlock: no vote or boost lookup.
    expect(entitlement.votes + entitlement.boosts).toBe(0);
  });

  it("adds what a vote unlocks (24/7 and quality only), never the queue perks", async () => {
    entitlement.voted = true;
    const perks = await premiumFeaturesOf("u1", ["stay_24_7", "priority_queue"]);
    expect([...perks]).toEqual(["stay_24_7"]);
  });

  it("adds a support-server booster's perks", async () => {
    entitlement.boosted = true;
    const perks = await premiumFeaturesOf("u1", ["priority_queue", "bigger_queue", "longer_songs"]);
    expect([...perks].sort()).toEqual(["bigger_queue", "longer_songs", "priority_queue"]);
  });

  it("is empty for a free member", async () => {
    expect((await premiumFeaturesOf("u1", ["priority_queue", "longer_songs"])).size).toBe(0);
  });

  it("is what hasPremiumFeature answers, one feature at a time", async () => {
    entitlement.features = ["longer_songs"];
    expect(await hasPremiumFeature("u1", "longer_songs")).toBe(true);
    expect(await hasPremiumFeature("u1", "priority_queue")).toBe(false);
  });
});
