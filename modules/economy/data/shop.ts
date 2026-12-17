/**
 * What /eco shop sells for coins. Coins spent here are burned: the shop is
 * the main coin sink next to crafting fees, market fees and the role shop.
 * Selling to the shop pays an item's `value` (data/items.ts), well under
 * these prices, so buying to resell never pays.
 *
 * Coins are never sold for money, here or anywhere: they have no cash value.
 */

export interface ShopEntry {
  /** An item id, or "vault" for a vault expansion. */
  id: string;
  price: number;
}

export const VAULT_ENTRY = "vault";

export const SHOP: readonly ShopEntry[] = [
  { id: "rod_wood", price: 450 },
  { id: "bow_wood", price: 450 },
  { id: "pickaxe_wood", price: 450 },
  { id: "bait", price: 60 },
  { id: "luck_charm", price: 750 },
  { id: "energy_drink", price: 300 },
  { id: "repair_kit", price: 500 },
  { id: VAULT_ENTRY, price: 0 }
];

export function shopEntry(id: string): ShopEntry | undefined {
  return SHOP.find((entry) => entry.id === id);
}

/** Most of one shop item bought at once. */
export const MAX_SHOP_QUANTITY = 50;
