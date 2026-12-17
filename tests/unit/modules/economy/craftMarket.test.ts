import { describe, expect, it } from "vitest";
import { ACTIVITIES, isBulkSellable, itemDef, ITEMS, toolId } from "../../../../modules/economy/data/items";
import { RECIPES, recipeFor } from "../../../../modules/economy/data/recipes";
import { SHOP, VAULT_ENTRY } from "../../../../modules/economy/data/shop";
import { bestSpare, maxCrafts, returnsToInventory, shortfall, shouldEquip } from "../../../../modules/economy/services/craftLogic";
import {
  LISTING_FEE_RATE,
  listingFee,
  listingRefusal,
  MAX_ACTIVE_LISTINGS,
  priceBounds,
  saleProceeds,
  saleTax
} from "../../../../modules/economy/services/marketLogic";

describe("item and recipe data", () => {
  it("has a recipe for every tool tier, from real items", () => {
    for (const activity of ACTIVITIES) {
      for (let tier = 1; tier <= 5; tier++) {
        const recipe = recipeFor(toolId(activity, tier));
        expect(recipe, toolId(activity, tier)).toBeDefined();
        expect(itemDef(recipe!.output)!.tool).toMatchObject({ activity, tier });
      }
    }
    for (const recipe of RECIPES) {
      expect(itemDef(recipe.output), recipe.output).toBeDefined();
      for (const input of recipe.inputs) expect(itemDef(input.item), `${recipe.output} needs ${input.item}`).toBeDefined();
    }
  });

  it("makes better tools last longer and cost more to craft", () => {
    for (const activity of ACTIVITIES) {
      for (let tier = 2; tier <= 5; tier++) {
        const lower = itemDef(toolId(activity, tier - 1))!.tool!;
        const higher = itemDef(toolId(activity, tier))!.tool!;
        expect(higher.durability).toBeGreaterThan(lower.durability);
        expect(recipeFor(toolId(activity, tier))!.coins).toBeGreaterThanOrEqual(recipeFor(toolId(activity, tier - 1))!.coins);
      }
    }
  });

  it("never buys back from the shop for more than it sells", () => {
    for (const entry of SHOP) {
      if (entry.id === VAULT_ENTRY) continue;
      expect(entry.price, entry.id).toBeGreaterThan(itemDef(entry.id)!.value);
    }
  });

  it("bulk-sells fish and game below legendary, never ores, gems or materials", () => {
    expect(isBulkSellable(itemDef("trout")!)).toBe(true);
    expect(isBulkSellable(itemDef("boot")!)).toBe(true);
    expect(isBulkSellable(itemDef("diamond")!)).toBe(false);
    expect(isBulkSellable(itemDef("iron_ore")!)).toBe(false);
    expect(isBulkSellable(itemDef("wood")!)).toBe(false);
    for (const item of ITEMS.values()) if (item.rarity === "legendary" || item.rarity === "mythic") expect(isBulkSellable(item), item.id).toBe(false);
  });
});

describe("crafting", () => {
  const rod2 = recipeFor("rod_copper")!;

  it("lists what is missing, times the amount", () => {
    const enough = Object.fromEntries(rod2.inputs.map((i) => [i.item, i.quantity * 2]));
    expect(shortfall(rod2, enough, 2)).toEqual([]);
    const short = shortfall(rod2, { ...enough, copper_ore: 3 }, 1);
    expect(short).toEqual([{ item: "copper_ore", need: 8, have: 3 }]);
  });

  it("counts how many crafts the items and coins allow", () => {
    const items = Object.fromEntries(rod2.inputs.map((i) => [i.item, i.quantity * 3]));
    expect(maxCrafts(rod2, items, rod2.coins * 10)).toBe(3);
    expect(maxCrafts(rod2, items, rod2.coins * 2)).toBe(2);
    expect(maxCrafts(rod2, {}, 1e9)).toBe(0);
  });

  it("equips a crafted tool only when it beats the one in hand", () => {
    expect(shouldEquip(null, "rod_iron")).toBe(true);
    expect(shouldEquip({ item: "rod_wood", durability: 1 }, "rod_iron")).toBe(true);
    expect(shouldEquip({ item: "rod_gold", durability: 1 }, "rod_iron")).toBe(false);
  });

  it("returns an unused tool to the inventory and recycles a worn one", () => {
    const full = itemDef("rod_wood")!.tool!.durability;
    expect(returnsToInventory({ item: "rod_wood", durability: full })).toBe(true);
    expect(returnsToInventory({ item: "rod_wood", durability: full - 1 })).toBe(false);
  });

  it("picks the best spare for the activity", () => {
    expect(bestSpare({ rod_wood: 1, rod_gold: 2, pickaxe_mythril: 1, trout: 9 }, "fish")).toBe("rod_gold");
    expect(bestSpare({ rod_gold: 0 }, "fish")).toBeNull();
  });
});

describe("market", () => {
  it("charges a listing fee up front and a tax on the sale", () => {
    expect(listingFee(10)).toBe(1);
    expect(listingFee(10_000)).toBe(10_000 * LISTING_FEE_RATE);
    expect(saleTax(1_000)).toBe(50);
    expect(saleProceeds(1_000)).toBe(950);
    expect(saleProceeds(1)).toBe(0);
  });

  it("keeps a sale a coin sink: the seller never gets the whole price", () => {
    for (const total of [1, 19, 20, 999, 123_457]) expect(saleProceeds(total) + listingFee(total)).toBeLessThan(total + 1);
  });

  it("bounds prices around the item's value", () => {
    const trout = itemDef("trout")!.value;
    expect(priceBounds("trout")).toEqual({ min: Math.floor(trout / 2), max: trout * 25 });
    expect(priceBounds("nope")).toBeNull();
  });

  it("refuses bad listings, in a useful order", () => {
    const trout = itemDef("trout")!.value;
    const ok = { itemId: "trout", quantity: 5, unitPrice: trout, owned: 10, wallet: 1_000, active: 0 };
    expect(listingRefusal(ok)).toBeNull();
    expect(listingRefusal({ ...ok, itemId: "nope" })).toBe("unknownItem");
    expect(listingRefusal({ ...ok, quantity: 0 })).toBe("quantity");
    expect(listingRefusal({ ...ok, quantity: 2.5 })).toBe("quantity");
    expect(listingRefusal({ ...ok, owned: 4 })).toBe("notEnoughItems");
    expect(listingRefusal({ ...ok, unitPrice: 1 })).toBe("priceLow");
    expect(listingRefusal({ ...ok, unitPrice: trout * 26 })).toBe("priceHigh");
    expect(listingRefusal({ ...ok, active: MAX_ACTIVE_LISTINGS })).toBe("tooMany");
    expect(listingRefusal({ ...ok, wallet: 0 })).toBe("fee");
  });
});
