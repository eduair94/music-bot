import { type ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { described } from "../services/described";
import { MAX_ROLE_PRICE, runAddRole, runBuyRole, runRemoveRole, runRoleList } from "../services/roleShop";

/**
 * /roles: this server's role shop. list and buy for everyone; add and
 * remove need Manage Roles (checked when run: Discord sets default
 * permissions per command, not per subcommand).
 */
export default {
  data: described(new SlashCommandBuilder().setName("roles"), "economy.cmd.roles")
    .addSubcommand((sub) => described(sub.setName("list"), "economy.roles.cmd.list"))
    .addSubcommand((sub) =>
      described(sub.setName("buy"), "economy.roles.cmd.buy").addRoleOption((o) => described(o.setName("role"), "economy.option.roleBuy").setRequired(true))
    )
    .addSubcommand((sub) =>
      described(sub.setName("add"), "economy.roles.cmd.add")
        .addRoleOption((o) => described(o.setName("role"), "economy.option.roleSell").setRequired(true))
        .addIntegerOption((o) => described(o.setName("price"), "economy.option.rolePrice").setRequired(true).setMinValue(1).setMaxValue(MAX_ROLE_PRICE))
    )
    .addSubcommand((sub) =>
      described(sub.setName("remove"), "economy.roles.cmd.remove").addRoleOption((o) => described(o.setName("role"), "economy.option.roleRemove").setRequired(true))
    ),
  cooldown: 3,
  category: "economy",
  execute(interaction: ChatInputCommandInteraction<"cached">) {
    switch (interaction.options.getSubcommand()) {
      case "buy":
        return runBuyRole(interaction, interaction.options.getRole("role", true).id);
      case "add":
        return runAddRole(interaction, interaction.options.getRole("role", true), interaction.options.getInteger("price", true));
      case "remove":
        return runRemoveRole(interaction, interaction.options.getRole("role", true).id);
      default:
        return runRoleList(interaction);
    }
  }
} satisfies Command;
