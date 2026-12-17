import {
  ActionRowBuilder,
  MessageComponentInteraction,
  MessageFlags,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder
} from "discord.js";
import { GuildSettingsService } from "../../services/guildSettings";
import { toggleableModules } from "../../structs/moduleLoader";
import { i18n } from "../../utils/i18n";
import { SettingsHandlerContext } from "./types";

/**
 * /settings modules — which feature modules (modules/registry.ts) the server
 * uses. One multi-select holds the modules that are on; saving it turns the
 * unselected ones off for everyone (the router refuses their commands and
 * buttons, utils/serverRules.ts). Music itself is not a module and stays on.
 */

/** Disabled modules after a pick: every toggleable module that was not selected. */
export function disabledAfterPick(available: readonly string[], selected: readonly string[]): string[] {
  const on = new Set(selected);
  return available.filter((name) => !on.has(name));
}

function moduleLines(available: readonly string[], disabled: readonly string[]): string {
  return available
    .map((name) => {
      const state = disabled.includes(name) ? "⚪" : "🟢";
      return `${state} **${i18n.__(`modules.${name}.name`)}** — ${i18n.__(`modules.${name}.description`)}`;
    })
    .join("\n");
}

export async function handleModules({ interaction, settings }: SettingsHandlerContext) {
  const available = toggleableModules();
  if (available.length === 0) {
    return interaction.reply({ content: i18n.__("settings.modules.none"), flags: MessageFlags.Ephemeral });
  }
  const disabled = settings.disabledModules ?? [];

  const select = new StringSelectMenuBuilder()
    .setCustomId("settings:modules")
    .setPlaceholder(i18n.__("settings.modules.placeholder"))
    .setMinValues(0)
    .setMaxValues(available.length)
    .addOptions(
      available.map((name) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(i18n.__(`modules.${name}.name`))
          .setDescription(i18n.__(`modules.${name}.description`).slice(0, 100))
          .setValue(name)
          .setDefault(!disabled.includes(name))
      )
    );

  return interaction.reply({
    content: [i18n.__("settings.modules.prompt"), moduleLines(available, disabled)].join("\n\n"),
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] }
  });
}

export async function onModulesComponent(interaction: MessageComponentInteraction<"cached">) {
  if (!interaction.isStringSelectMenu()) return;
  const available = toggleableModules();
  const disabledModules = disabledAfterPick(available, interaction.values);
  await GuildSettingsService.getInstance().updateSettings(interaction.guildId, { disabledModules });
  return interaction.update({
    content: [i18n.__("settings.modules.saved"), moduleLines(available, disabledModules)].join("\n\n"),
    allowedMentions: { parse: [] }
  });
}
