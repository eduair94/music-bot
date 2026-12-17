import {
  type AutocompleteInteraction,
  ButtonBuilder,
  ButtonStyle,
  type ChatInputCommandInteraction,
  ContainerBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder
} from "discord.js";
import type { Command } from "../../../interfaces/Command";
import { aiAccess } from "../../../services/ai/aiAccess";
import { claudeCredits } from "../../../services/ai/claudeCredits";
import { safeText } from "../../../utils/format";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { allCharacters, builtinCharacters, characterChoices, customCharacters, findCharacter } from "../services/catalog";
import { characterLimits } from "../services/logic";
import { forgetMemory } from "../services/memory";
import { characterModal, described, EPHEMERAL, infoCard, listCard, NS, V2 } from "../services/ui";

/**
 * /character — everything about the AI characters except talking to them:
 *   list    every character of this server (built-in and custom)
 *   info    who a character is, with a Talk button
 *   create  a custom character (Manage Server; the form is a modal, reviewed by Claude on submit)
 *   edit    change a custom character (Manage Server)
 *   delete  remove a custom character and what it remembers (Manage Server, confirmed)
 *   forget  erase what one character, or all of them, remember of you
 * The modal submits and the delete buttons are answered in components/handlers.ts.
 */

const isManager = (interaction: ChatInputCommandInteraction<"cached">) => interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild);

const character: Command = {
  data: new SlashCommandBuilder()
    .setName("character")
    .setDescription(i18n.__("characters.character.description"))
    .setDescriptionLocalizations(descriptionLocalizations("characters.character.description") ?? null)
    .addSubcommand((sub) => described(sub.setName("list"), "characters.character.list.description"))
    .addSubcommand((sub) =>
      described(sub.setName("info"), "characters.character.info.description").addStringOption((opt) =>
        described(opt.setName("character"), "characters.character.characterOption").setRequired(true).setAutocomplete(true)
      )
    )
    .addSubcommand((sub) => described(sub.setName("create"), "characters.character.create.description"))
    .addSubcommand((sub) =>
      described(sub.setName("edit"), "characters.character.edit.description").addStringOption((opt) =>
        described(opt.setName("character"), "characters.character.customOption").setRequired(true).setAutocomplete(true)
      )
    )
    .addSubcommand((sub) =>
      described(sub.setName("delete"), "characters.character.delete.description").addStringOption((opt) =>
        described(opt.setName("character"), "characters.character.customOption").setRequired(true).setAutocomplete(true)
      )
    )
    .addSubcommand((sub) =>
      described(sub.setName("forget"), "characters.character.forget.description").addStringOption((opt) =>
        described(opt.setName("character"), "characters.character.forgetOption").setAutocomplete(true)
      )
    ),
  cooldown: 3,
  category: "ai",
  /** Hidden with /talk: without Claude there is nobody to talk to. */
  isAvailable: () => claudeCredits().configured,

  async autocomplete(interaction: AutocompleteInteraction) {
    if (!interaction.inCachedGuild()) return interaction.respond([]);
    const onlyCustom = ["edit", "delete"].includes(interaction.options.getSubcommand());
    const characters = onlyCustom ? await customCharacters(interaction.guildId) : await allCharacters(interaction.guildId);
    return interaction.respond(characterChoices(characters, interaction.options.getFocused(), onlyCustom));
  },

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    switch (interaction.options.getSubcommand()) {
      case "list":
        return list(interaction);
      case "info":
        return info(interaction);
      case "create":
        return create(interaction);
      case "edit":
        return edit(interaction);
      case "delete":
        return remove(interaction);
      case "forget":
        return forget(interaction);
    }
  }
};

export default character;

async function list(interaction: ChatInputCommandInteraction<"cached">) {
  await interaction.deferReply({ flags: EPHEMERAL });
  const [customs, access] = await Promise.all([customCharacters(interaction.guildId), aiAccess(interaction.user.id, interaction.guildId)]);
  const card = listCard(builtinCharacters(), customs, characterLimits(access).customCharacters);
  return interaction.editReply({ components: [card], flags: V2, allowedMentions: { parse: [] } });
}

async function info(interaction: ChatInputCommandInteraction<"cached">) {
  const found = await findCharacter(interaction.guildId, interaction.options.getString("character", true));
  if (!found) return interaction.reply({ content: `❓ ${i18n.__("characters.notFound")}`, flags: EPHEMERAL });
  return interaction.reply({ components: [infoCard(found)], flags: V2 | EPHEMERAL, allowedMentions: { parse: [] } });
}

function needsManager(interaction: ChatInputCommandInteraction<"cached">) {
  return interaction.reply({ content: `🔒 ${i18n.__("characters.manage.needManageServer")}`, flags: EPHEMERAL });
}

async function create(interaction: ChatInputCommandInteraction<"cached">) {
  if (!isManager(interaction)) return needsManager(interaction);
  return interaction.showModal(characterModal(`${NS}:create`, i18n.__("characters.form.createTitle")));
}

/** The custom character an edit or delete names, or a private reply saying why there is none. */
async function customNamed(interaction: ChatInputCommandInteraction<"cached">) {
  const found = await findCharacter(interaction.guildId, interaction.options.getString("character", true));
  if (!found) {
    await interaction.reply({ content: `❓ ${i18n.__("characters.notFound")}`, flags: EPHEMERAL });
    return null;
  }
  if (found.builtin) {
    await interaction.reply({ content: `🔒 ${i18n.__("characters.manage.builtinLocked")}`, flags: EPHEMERAL });
    return null;
  }
  return found;
}

async function edit(interaction: ChatInputCommandInteraction<"cached">) {
  if (!isManager(interaction)) return needsManager(interaction);
  const found = await customNamed(interaction);
  if (!found) return;
  return interaction.showModal(characterModal(`${NS}:edit:${found.key}`, i18n.__mf("characters.form.editTitle", { name: found.name }), found));
}

async function remove(interaction: ChatInputCommandInteraction<"cached">) {
  if (!isManager(interaction)) return needsManager(interaction);
  const found = await customNamed(interaction);
  if (!found) return;
  const card = new ContainerBuilder()
    .setAccentColor(found.color)
    .addTextDisplayComponents((t) =>
      t.setContent(`### 🗑️ ${i18n.__mf("characters.manage.deleteQuestion", { name: `${found.emoji} ${safeText(found.name, 32)}` })}\n${i18n.__("characters.manage.deleteDetail")}`)
    )
    .addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder().setCustomId(`${NS}:delete:${found.key}`).setLabel(i18n.__("characters.manage.deleteConfirm")).setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`${NS}:keep`).setLabel(i18n.__("characters.manage.deleteCancel")).setStyle(ButtonStyle.Secondary)
      )
    );
  return interaction.reply({ components: [card], flags: V2 | EPHEMERAL });
}

async function forget(interaction: ChatInputCommandInteraction<"cached">) {
  const named = interaction.options.getString("character");
  if (!named) {
    const erased = await forgetMemory(interaction.guildId, interaction.user.id);
    return interaction.reply({ content: `🧹 ${i18n.__mf("characters.forget.all", { count: erased })}`, flags: EPHEMERAL });
  }
  const found = await findCharacter(interaction.guildId, named);
  if (!found) return interaction.reply({ content: `❓ ${i18n.__("characters.notFound")}`, flags: EPHEMERAL });
  const erased = await forgetMemory(interaction.guildId, interaction.user.id, found.key);
  const key = erased ? "characters.forget.one" : "characters.forget.nothing";
  return interaction.reply({ content: `🧹 ${i18n.__mf(key, { name: safeText(found.name, 32) })}`, flags: EPHEMERAL });
}
