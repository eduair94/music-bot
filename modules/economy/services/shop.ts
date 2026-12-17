import { type RepliableInteraction, StringSelectMenuBuilder } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { itemDef } from "../data/items";
import { SHOP, VAULT_ENTRY } from "../data/shop";
import type { Account } from "./accounts";
import { buyFromShop, sellBulk, sellToShop, type UseResult, useItem } from "./inventory";
import { levelForXp, vaultCapacity, vaultUpgradePrice, VAULT_PER_UPGRADE } from "./progressLogic";
import { begin } from "./session";
import { ACCENT, ACTIVITY_EMOJI, card, coins, itemLabel, itemName, num, respond, tell, WIN } from "./ui";

/** /eco shop, buy, sell and use. */

function entryPrice(id: string, account: Account): number {
  return id === VAULT_ENTRY ? vaultUpgradePrice(account.vaultUpgrades) : (SHOP.find((e) => e.id === id)?.price ?? 0);
}

function entryLabel(id: string): string {
  return id === VAULT_ENTRY ? `🏦 ${i18n.__("economy.shop.vault")}` : itemLabel(id);
}

function entryDescription(id: string): string {
  if (id === VAULT_ENTRY) return i18n.__mf("economy.shop.vaultInfo", { coins: num(VAULT_PER_UPGRADE) });
  const def = itemDef(id);
  if (def?.tool) return i18n.__mf("economy.shop.toolInfo", { uses: def.tool.durability, emoji: ACTIVITY_EMOJI[def.tool.activity] });
  return i18n.__(`economy.use.info.${def?.use?.type ?? "none"}`);
}

export function renderShop(account: Account, ownerId: string) {
  const lines = SHOP.map((entry) => {
    const price = entryPrice(entry.id, account);
    const afford = account.wallet >= price ? "" : " 🔒";
    return `**${entryLabel(entry.id)}** · ${coins(price)}${afford}\n-# ${entryDescription(entry.id)}`;
  });
  const capacity = vaultCapacity(levelForXp(account.xp), account.vaultUpgrades);
  const container = card(
    ACCENT,
    `🛒 ${i18n.__("economy.shop.title")}`,
    `👛 ${coins(account.wallet)} · 🏦 ${num(account.vault)}/${num(capacity)}`,
    lines.join("\n"),
    `-# ${i18n.__mf("economy.shop.footer", { buy: mention("eco", "buy"), sell: mention("eco", "sell"), market: mention("eco", "market") })}`
  );
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`economy:shop:${ownerId}`)
    .setPlaceholder(i18n.__("economy.shop.pick"))
    .addOptions(
      SHOP.map((entry) => ({
        label: (entry.id === VAULT_ENTRY ? i18n.__("economy.shop.vault") : itemName(entry.id)).slice(0, 100),
        value: entry.id,
        emoji: entry.id === VAULT_ENTRY ? "🏦" : itemDef(entry.id)?.emoji,
        description: i18n.__mf("economy.shop.price", { coins: num(entryPrice(entry.id, account)) }).slice(0, 100)
      }))
    );
  return container.addActionRowComponents((row) => row.setComponents(menu));
}

export async function runShop(interaction: RepliableInteraction, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  return respond(interaction, renderShop(session.account, interaction.user.id), { update, notes: session.notes });
}

export async function runBuy(interaction: RepliableInteraction, entryId: string, quantity: number): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = await buyFromShop(session.account, entryId, quantity);
  if (!result.ok) {
    if (result.reason === "funds") return tell(interaction, `🪙 ${i18n.__mf("economy.shop.funds", { coins: coins(result.price ?? 0), wallet: coins(session.account.wallet) })}`);
    if (result.reason === "quantity") return tell(interaction, `❌ ${i18n.__("economy.shop.quantity")}`);
    return tell(interaction, `❌ ${i18n.__mf("economy.shop.unknown", { command: mention("eco", "shop") })}`);
  }
  const what = result.itemId === VAULT_ENTRY ? `🏦 ${i18n.__("economy.shop.vault")}` : itemLabel(result.itemId, result.quantity);
  const lines = [i18n.__mf("economy.shop.bought", { item: `**${what}**`, coins: coins(result.price) })];
  if (result.equipped) lines.push(`🧰 ${i18n.__mf("economy.craft.equipped", { item: itemLabel(result.itemId) })}`);
  if (result.itemId === VAULT_ENTRY && result.after) {
    lines.push(`🏦 ${i18n.__mf("economy.shop.vaultNow", { coins: coins(vaultCapacity(levelForXp(result.after.xp), result.after.vaultUpgrades)) })}`);
  }
  if (result.after) lines.push(`-# 👛 ${coins(result.after.wallet)}`);
  return respond(interaction, card(WIN, `🛒 ${i18n.__("economy.shop.title")}`, lines.join("\n")), { notes: session.notes });
}

/** /eco sell item [amount]; item "@catches" sells every fish and game below legendary. */
export const SELL_ALL_CATCHES = "@catches";

export async function runSell(interaction: RepliableInteraction, itemId: string, quantity: number | null, ephemeral = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = itemId === SELL_ALL_CATCHES ? await sellBulk(session.account) : await sellToShop(session.account, itemId, quantity);
  if (!result.ok) {
    if (result.reason === "nothing") return tell(interaction, `🎒 ${i18n.__("economy.sell.nothing")}`);
    if (result.reason === "unsellable") return tell(interaction, `❌ ${i18n.__("economy.sell.unsellable")}`);
    return tell(interaction, `🎒 ${i18n.__mf("economy.sell.notOwned", { item: itemDef(itemId) ? itemLabel(itemId) : itemId })}`);
  }
  const what = result.sold.length === 1 ? itemLabel(result.sold[0].itemId, result.sold[0].quantity) : i18n.__mf("economy.sell.lots", { count: result.sold.reduce((s, l) => s + l.quantity, 0) });
  return respond(
    interaction,
    card(WIN, `🪙 ${i18n.__("economy.sell.title")}`, i18n.__mf("economy.sell.done", { item: `**${what}**`, coins: coins(result.coins) }), `-# 👛 ${coins(result.after.wallet)}`),
    { ephemeral, notes: session.notes }
  );
}

function useText(result: Extract<UseResult, { ok: true }>, itemId: string): string {
  switch (result.type) {
    case "luck":
    case "bait":
      return i18n.__mf(`economy.use.${result.type}`, { count: result.charges });
    case "energy":
      return i18n.__mf("economy.use.energy", { activities: result.cleared.map((a) => ACTIVITY_EMOJI[a]).join(" ") });
    case "repair":
      return i18n.__mf("economy.use.repair", { tool: itemLabel(result.tool), uses: num(result.durability) });
    case "chest":
      return i18n.__mf("economy.use.chest", { coins: coins(result.coins), items: result.items.map((d) => itemLabel(d.itemId, d.quantity)).join(" · ") });
    case "equip": {
      const replaced = result.result.replaced;
      const note = replaced ? ` ${i18n.__mf(result.result.recycled ? "economy.use.recycled" : "economy.use.stored", { tool: itemLabel(replaced.item) })}` : "";
      return `${i18n.__mf("economy.use.equip", { tool: itemLabel(itemId) })}${note}`;
    }
  }
}

export async function runUse(interaction: RepliableInteraction, itemId: string): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = await useItem(session.account, itemId);
  if (!result.ok) {
    if (result.reason === "busy") return tell(interaction, `⚠️ ${i18n.__("economy.busy")}`);
    return tell(interaction, `🎒 ${i18n.__mf(`economy.use.refused.${result.reason}`, { item: itemDef(itemId) ? itemLabel(itemId) : itemId, shop: mention("eco", "shop") })}`);
  }
  return respond(interaction, card(WIN, `${itemDef(itemId)?.emoji ?? "🎒"} ${i18n.__("economy.use.title")}`, useText(result, itemId)), { notes: session.notes });
}
