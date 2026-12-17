import { ACTIVITIES, type Activity, isBulkSellable, itemDef } from "../data/items";
import { MAX_SHOP_QUANTITY, shopEntry, VAULT_ENTRY } from "../data/shop";
import { type Account, activeCooldowns, autoEquip, change, equipTool, type EquipResult, mintIncrements } from "./accounts";
import { openChest, type MaterialDrop } from "./lootLogic";
import { vaultUpgradePrice } from "./progressLogic";
import { questIncrements } from "./questLogic";
import { liveRng } from "./rng";

/**
 * Items in and out of the inventory: selling to the shop, buying from it,
 * and using consumables and tools. One conditional update each.
 */

export type SellResult = { ok: true; coins: number; sold: Array<{ itemId: string; quantity: number }>; after: Account } | { ok: false; reason: "notOwned" | "unsellable" | "nothing" };

/** Sell to the shop at the item's value (coins earned from play). */
export async function sellToShop(account: Account, itemId: string, quantity: number | null, nowMs = Date.now()): Promise<SellResult> {
  const def = itemDef(itemId);
  if (!def || def.value <= 0) return { ok: false, reason: "unsellable" };
  const held = account.items[itemId] ?? 0;
  const count = Math.min(quantity ?? held, held);
  if (count <= 0) return { ok: false, reason: "notOwned" };
  return sellMany(account, [{ itemId, quantity: count }], nowMs);
}

/** Sell every fish, game and junk below legendary (see isBulkSellable). */
export async function sellBulk(account: Account, nowMs = Date.now()): Promise<SellResult> {
  const lots = Object.entries(account.items)
    .filter(([id, count]) => {
      const def = itemDef(id);
      return count > 0 && def !== undefined && isBulkSellable(def);
    })
    .map(([itemId, quantity]) => ({ itemId, quantity }));
  if (!lots.length) return { ok: false, reason: "nothing" };
  return sellMany(account, lots, nowMs);
}

async function sellMany(account: Account, lots: Array<{ itemId: string; quantity: number }>, nowMs: number): Promise<SellResult> {
  const coins = lots.reduce((sum, lot) => sum + (itemDef(lot.itemId)?.value ?? 0) * lot.quantity, 0);
  const pieces = lots.reduce((sum, lot) => sum + lot.quantity, 0);
  const after = await change({
    userId: account.userId,
    wallet: coins,
    items: Object.fromEntries(lots.map((lot) => [lot.itemId, -lot.quantity])),
    inc: { ...mintIncrements(coins, nowMs), "stats.sold": pieces, ...questIncrements("sell", pieces, nowMs) }
  });
  return after ? { ok: true, coins, sold: lots, after } : { ok: false, reason: "notOwned" };
}

export type BuyResult =
  | { ok: true; itemId: string; quantity: number; price: number; equipped: boolean; after: Account | null }
  | { ok: false; reason: "unknown" | "funds" | "quantity"; price?: number };

/** Buy from the shop (coins burned). The vault entry buys one expansion. */
export async function buyFromShop(account: Account, entryId: string, quantity: number): Promise<BuyResult> {
  const entry = shopEntry(entryId);
  if (!entry) return { ok: false, reason: "unknown" };
  if (entry.id === VAULT_ENTRY) {
    const price = vaultUpgradePrice(account.vaultUpgrades);
    if (account.wallet < price) return { ok: false, reason: "funds", price };
    const after = await change({
      userId: account.userId,
      wallet: -price,
      inc: { vaultUpgrades: 1 },
      where: { vaultUpgrades: account.vaultUpgrades }
    });
    return after ? { ok: true, itemId: VAULT_ENTRY, quantity: 1, price, equipped: false, after } : { ok: false, reason: "funds", price };
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_SHOP_QUANTITY) return { ok: false, reason: "quantity" };
  const price = entry.price * quantity;
  const after = await change({ userId: account.userId, wallet: -price, items: { [entry.id]: quantity } });
  if (!after) return { ok: false, reason: "funds", price };
  const equipped = itemDef(entry.id)?.tool ? await autoEquip(account.userId, entry.id) : false;
  return { ok: true, itemId: entry.id, quantity, price, equipped, after };
}

export type UseResult =
  | { ok: true; type: "luck" | "bait"; charges: number; after: Account }
  | { ok: true; type: "energy"; cleared: Activity[] }
  | { ok: true; type: "repair"; tool: string; durability: number }
  | { ok: true; type: "chest"; coins: number; items: MaterialDrop[] }
  | { ok: true; type: "equip"; result: Extract<EquipResult, { ok: true }>; itemId: string }
  | { ok: false; reason: "notOwned" | "notUsable" | "noCooldown" | "noTool" | "busy" };

/** Use one consumable, or equip a tool. */
export async function useItem(account: Account, itemId: string, nowMs = Date.now()): Promise<UseResult> {
  const def = itemDef(itemId);
  if (!def) return { ok: false, reason: "notUsable" };
  if ((account.items[itemId] ?? 0) < 1) return { ok: false, reason: "notOwned" };
  if (def.tool) {
    const result = await equipTool(account.userId, itemId);
    return result.ok ? { ok: true, type: "equip", result, itemId } : { ok: false, reason: result.reason === "busy" ? "busy" : "notOwned" };
  }
  const effect = def.use;
  if (!effect) return { ok: false, reason: "notUsable" };
  const spend = { [itemId]: -1 };

  switch (effect.type) {
    case "luck":
    case "bait": {
      const after = await change({ userId: account.userId, items: spend, inc: { [`effects.${effect.type}`]: effect.charges } });
      return after ? { ok: true, type: effect.type, charges: after.effects[effect.type], after } : { ok: false, reason: "busy" };
    }
    case "energy": {
      const cleared = activeCooldowns(account, nowMs);
      if (!cleared.length) return { ok: false, reason: "noCooldown" };
      const after = await change({
        userId: account.userId,
        items: spend,
        set: Object.fromEntries(ACTIVITIES.map((activity) => [`cooldowns.${activity}`, new Date(nowMs)]))
      });
      return after ? { ok: true, type: "energy", cleared } : { ok: false, reason: "busy" };
    }
    case "repair": {
      // The most worn equipped tool, by share of durability left.
      const worn = ACTIVITIES.map((activity) => ({ activity, slot: account.tools[activity] }))
        .filter((x) => x.slot && (itemDef(x.slot.item)?.tool?.durability ?? 0) > x.slot.durability)
        .sort((a, b) => a.slot!.durability / (itemDef(a.slot!.item)?.tool?.durability ?? 1) - b.slot!.durability / (itemDef(b.slot!.item)?.tool?.durability ?? 1))[0];
      if (!worn?.slot) return { ok: false, reason: "noTool" };
      const max = itemDef(worn.slot.item)?.tool?.durability ?? worn.slot.durability;
      const after = await change({
        userId: account.userId,
        items: spend,
        where: { [`tools.${worn.activity}.item`]: worn.slot.item },
        set: { [`tools.${worn.activity}.durability`]: max }
      });
      return after ? { ok: true, type: "repair", tool: worn.slot.item, durability: max } : { ok: false, reason: "busy" };
    }
    case "chest": {
      const contents = openChest(liveRng);
      const items: Record<string, number> = { ...spend };
      const inc: Record<string, number> = { earned: contents.coins };
      for (const drop of contents.items) {
        items[drop.itemId] = (items[drop.itemId] ?? 0) + drop.quantity;
        inc[`caught.${drop.itemId}`] = drop.quantity;
      }
      const after = await change({ userId: account.userId, wallet: contents.coins, items, inc });
      return after ? { ok: true, type: "chest", coins: contents.coins, items: contents.items } : { ok: false, reason: "busy" };
    }
  }
}
