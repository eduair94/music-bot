import { beforeEach, describe, expect, it, vi } from "vitest";

const entitlement = vi.hoisted(() => ({ features: [] as string[] }));

vi.mock("../../services/patreon", () => ({
  PatreonService: { getInstance: () => ({ getPremiumFeatures: async () => ({ features: entitlement.features }) }) }
}));
// The member has neither voted nor boosted; which perks those unlock stays real.
vi.mock("../../services/votes", async (original) => ({
  ...(await original<typeof import("../../services/votes")>()),
  hasActiveVote: async () => false
}));
vi.mock("../../services/boosters", async (original) => ({
  ...(await original<typeof import("../../services/boosters")>()),
  isSupportBooster: async () => false
}));

import { takeRefusal } from "../../services/telemetry/events";
import { requirePremiumFeature } from "../../utils/premiumCheck";

function interaction(over: Record<string, unknown> = {}): any {
  return { user: { id: "user-1" }, deferred: false, replied: false, reply: vi.fn(async () => undefined), editReply: vi.fn(async () => undefined), ...over };
}

describe("requirePremiumFeature", () => {
  beforeEach(() => {
    entitlement.features = [];
  });

  it("answers with the offer and notes which perk was refused", async () => {
    const i = interaction();
    expect(await requirePremiumFeature(i, "stay_24_7")).toBe(false);
    expect(i.reply).toHaveBeenCalledTimes(1);
    expect(takeRefusal(i)).toBe("premium:stay_24_7");
  });

  it("edits the reply when the command already deferred", async () => {
    const i = interaction({ deferred: true });
    expect(await requirePremiumFeature(i, "max_quality")).toBe(false);
    expect(i.editReply).toHaveBeenCalledTimes(1);
    expect(i.reply).not.toHaveBeenCalled();
    expect(takeRefusal(i)).toBe("premium:max_quality");
  });

  it("lets an entitled member through without a refusal", async () => {
    entitlement.features = ["stay_24_7"];
    const i = interaction();
    expect(await requirePremiumFeature(i, "stay_24_7")).toBe(true);
    expect(i.reply).not.toHaveBeenCalled();
    expect(takeRefusal(i)).toBeUndefined();
  });
});
