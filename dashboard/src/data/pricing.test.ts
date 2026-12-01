import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import { FOUNDER_SPOTS } from "../../../shared/links";
import landing from "../../messages/en/landing.json";
import { LANGUAGE_COUNT } from "../lib/site";
import { PRICING_TIERS } from "./pricing";

/** The cards render the catalog; the assistant reads this file. They must say the same. */
describe("pricing copy in messages/en/landing.json", () => {
  const tiers = landing.pricing.tiers as Record<
    string,
    { name?: string; description: string; cta: string; features: Record<string, string> }
  >;
  const values = { count: LANGUAGE_COUNT, spots: FOUNDER_SPOTS };
  const render = (message: string | undefined) =>
    message === undefined ? undefined : String(new IntlMessageFormat(message, "en").format(values));

  it("matches every tier", () => {
    for (const tier of PRICING_TIERS) {
      const copy = tiers[tier.id];
      expect(copy, tier.id).toBeDefined();
      if (copy.name) expect(copy.name).toBe(tier.name);
      expect(render(copy.description), tier.id).toBe(tier.description);
      expect(render(copy.cta), tier.id).toBe(tier.cta);
      expect(tier.featureIds).toHaveLength(tier.features.length);
      expect(Object.keys(copy.features)).toEqual(tier.featureIds);
      tier.features.forEach((feature, i) => {
        expect(render(copy.features[tier.featureIds[i]]), `${tier.id} ${tier.featureIds[i]}`).toBe(feature);
      });
    }
    expect(landing.pricing.perMonth).toBe(PRICING_TIERS.find((t) => t.id === "founder")?.period);
  });
});
