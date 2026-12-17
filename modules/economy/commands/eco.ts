import { type AutocompleteInteraction, type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { isItemId } from "../data/items";
import { MAX_SHOP_QUANTITY } from "../data/shop";
import { ownedItems, shopItems, tradableItems } from "../services/autocomplete";
import { described } from "../services/described";
import { MAX_LISTING_QUANTITY } from "../services/marketLogic";
import { runList, runListings, runMarket } from "../services/market";
import { runVault, runView } from "../services/profile";
import { runSeason } from "../services/season";
import { runBuy, runSell, runShop, runUse } from "../services/shop";

/**
 * /eco: the economy's everything-else, one global wallet and vault across
 * servers. Profile, inventory and collection; the shop (buy, sell, use);
 * the cross-server market (market, list, listings); the season; the vault.
 * The games and gathering have their own commands (/daily, /fish, /hunt,
 * /mine, /craft, /blackjack, /duel, /rob, /quests, /roles).
 */
export default {
  data: described(new SlashCommandBuilder().setName("eco"), "economy.cmd.eco")
    .addSubcommand((sub) =>
      described(sub.setName("profile"), "economy.eco.profile").addUserOption((o) => described(o.setName("user"), "economy.option.user"))
    )
    .addSubcommand((sub) =>
      described(sub.setName("inventory"), "economy.eco.inventory").addUserOption((o) => described(o.setName("user"), "economy.option.user"))
    )
    .addSubcommand((sub) =>
      described(sub.setName("collection"), "economy.eco.collection").addUserOption((o) => described(o.setName("user"), "economy.option.user"))
    )
    .addSubcommand((sub) =>
      described(sub.setName("use"), "economy.eco.use").addStringOption((o) => described(o.setName("item"), "economy.option.useItem").setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((sub) =>
      described(sub.setName("sell"), "economy.eco.sell")
        .addStringOption((o) => described(o.setName("item"), "economy.option.sellItem").setRequired(true).setAutocomplete(true))
        .addIntegerOption((o) => described(o.setName("amount"), "economy.option.sellAmount").setMinValue(1))
    )
    .addSubcommand((sub) => described(sub.setName("shop"), "economy.eco.shop"))
    .addSubcommand((sub) =>
      described(sub.setName("buy"), "economy.eco.buy")
        .addStringOption((o) => described(o.setName("item"), "economy.option.buyItem").setRequired(true).setAutocomplete(true))
        .addIntegerOption((o) => described(o.setName("amount"), "economy.option.buyAmount").setMinValue(1).setMaxValue(MAX_SHOP_QUANTITY))
    )
    .addSubcommand((sub) =>
      described(sub.setName("market"), "economy.eco.market").addStringOption((o) => described(o.setName("item"), "economy.option.marketItem").setAutocomplete(true))
    )
    .addSubcommand((sub) =>
      described(sub.setName("list"), "economy.eco.list")
        .addStringOption((o) => described(o.setName("item"), "economy.option.listItem").setRequired(true).setAutocomplete(true))
        .addIntegerOption((o) => described(o.setName("quantity"), "economy.option.listQuantity").setRequired(true).setMinValue(1).setMaxValue(MAX_LISTING_QUANTITY))
        .addIntegerOption((o) => described(o.setName("price"), "economy.option.listPrice").setRequired(true).setMinValue(1))
    )
    .addSubcommand((sub) => described(sub.setName("listings"), "economy.eco.listings"))
    .addSubcommand((sub) => described(sub.setName("season"), "economy.eco.season"))
    .addSubcommand((sub) =>
      described(sub.setName("deposit"), "economy.eco.deposit").addIntegerOption((o) => described(o.setName("amount"), "economy.option.depositAmount").setMinValue(1))
    )
    .addSubcommand((sub) =>
      described(sub.setName("withdraw"), "economy.eco.withdraw").addIntegerOption((o) => described(o.setName("amount"), "economy.option.withdrawAmount").setMinValue(1))
    ),
  cooldown: 2,
  category: "economy",

  async autocomplete(interaction: AutocompleteInteraction) {
    const query = String(interaction.options.getFocused());
    switch (interaction.options.getSubcommand()) {
      case "use":
        return ownedItems(interaction, "use", query);
      case "sell":
        return ownedItems(interaction, "sell", query);
      case "list":
        return ownedItems(interaction, "list", query);
      case "buy":
        return shopItems(interaction, query);
      case "market":
        return tradableItems(interaction, query);
      default:
        return interaction.respond([]);
    }
  },

  execute(interaction: ChatInputCommandInteraction<"cached">) {
    const options = interaction.options;
    switch (options.getSubcommand()) {
      case "inventory":
        return runView(interaction, "inventory", options.getUser("user"));
      case "collection":
        return runView(interaction, "collection", options.getUser("user"));
      case "use":
        return runUse(interaction, options.getString("item", true));
      case "sell":
        return runSell(interaction, options.getString("item", true), options.getInteger("amount"));
      case "shop":
        return runShop(interaction);
      case "buy":
        return runBuy(interaction, options.getString("item", true), options.getInteger("amount") ?? 1);
      case "market": {
        const item = options.getString("item");
        return runMarket(interaction, isItemId(item) ? item : null);
      }
      case "list":
        return runList(interaction, options.getString("item", true), options.getInteger("quantity", true), options.getInteger("price", true));
      case "listings":
        return runListings(interaction);
      case "season":
        return runSeason(interaction);
      case "deposit":
        return runVault(interaction, "deposit", options.getInteger("amount"));
      case "withdraw":
        return runVault(interaction, "withdraw", options.getInteger("amount"));
      default:
        return runView(interaction, "profile", options.getUser("user"));
    }
  }
} satisfies Command;
