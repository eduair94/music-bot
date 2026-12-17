import {
  type ButtonInteraction,
  ContainerBuilder,
  type ModalSubmitInteraction,
  PermissionFlagsBits,
  TextDisplayBuilder
} from "discord.js";
import { aiAccess } from "../../../services/ai/aiAccess";
import type { ComponentHandler } from "../../../structs/componentRouter";
import { safeText } from "../../../utils/format";
import { i18n } from "../../../utils/i18n";
import { serverRuleMessage } from "../../../utils/serverRules";
import { createCustomCharacter, deleteCustomCharacter, findCharacter, updateCustomCharacter } from "./catalog";
import { reviewCharacter } from "./generate";
import { characterLimits, type InputProblem, validateCharacter } from "./logic";
import { screenText } from "./safety";
import { runTalk } from "./talk";
import { ACCENT, EPHEMERAL, infoCard, talkModal, V2 } from "./ui";

/**
 * Persistent component handler of the module (namespace "characters",
 * registered by index.ts with the module's name, so its buttons stop where a
 * server turned the module off):
 *   reply:<key>   Reply / Talk button → the message modal
 *   say:<key>     that modal → one more turn of the conversation
 *   create        the new-character form
 *   edit:<key>    the edit form
 *   delete:<key>  confirm deleting a custom character
 *   keep          cancel the delete
 */

const MODULE = "characters";

export const handleCharacterComponent: ComponentHandler = async (interaction, args) => {
  if (!interaction.inCachedGuild()) return;
  const [action, key] = args;
  if (interaction.isButton()) {
    if (action === "reply" && key) return openTalk(interaction, key);
    if (action === "delete" && key) return confirmDelete(interaction, key);
    if (action === "keep") return interaction.update({ components: [notice(`↩️ ${i18n.__("characters.manage.deleteCancelled")}`)] });
  }
  if (interaction.isModalSubmit()) {
    if (action === "say" && key) return say(interaction, key);
    if (action === "create") return saveForm(interaction);
    if (action === "edit" && key) return saveForm(interaction, key);
  }
  return interaction.reply({ content: i18n.__("router.expired"), flags: EPHEMERAL });
};

function notice(text: string): ContainerBuilder {
  return new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(text));
}

async function openTalk(interaction: ButtonInteraction<"cached">, key: string) {
  // The button starts what /talk starts: same server rules (blacklist, channels, /talk turned off).
  const refusal = await serverRuleMessage(interaction, "talk", MODULE);
  if (refusal) return interaction.reply({ content: refusal, flags: EPHEMERAL });
  const character = await findCharacter(interaction.guildId, key);
  if (!character) return interaction.reply({ content: `❓ ${i18n.__("characters.gone")}`, flags: EPHEMERAL });
  return interaction.showModal(talkModal(character));
}

async function say(interaction: ModalSubmitInteraction<"cached">, key: string) {
  const character = await findCharacter(interaction.guildId, key);
  if (!character) return interaction.reply({ content: `❓ ${i18n.__("characters.gone")}`, flags: EPHEMERAL });
  return runTalk(interaction, character, interaction.fields.getTextInputValue("message"));
}

const isManager = (interaction: ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached">) =>
  interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild);

export function problemLine(problem: InputProblem): string {
  return `• ${i18n.__(`characters.form.problems.${problem.field}.${problem.reason}`)}`;
}

/** A modal field, or "" when the form had none (optional inputs left empty). */
function field(interaction: ModalSubmitInteraction, id: string): string {
  try {
    return interaction.fields.getTextInputValue(id);
  } catch {
    return "";
  }
}

async function saveForm(interaction: ModalSubmitInteraction<"cached">, editingKey?: string) {
  if (!isManager(interaction)) return interaction.reply({ content: `🔒 ${i18n.__("characters.manage.needManageServer")}`, flags: EPHEMERAL });
  const checked = validateCharacter({
    name: field(interaction, "name"),
    emoji: field(interaction, "emoji"),
    color: field(interaction, "color"),
    description: field(interaction, "description"),
    persona: field(interaction, "persona")
  });
  if (!checked.ok) {
    const lines = [`⚠️ ${i18n.__("characters.form.problems.title")}`, ...checked.problems.map(problemLine)];
    return interaction.reply({ content: lines.join("\n"), flags: EPHEMERAL });
  }
  const value = checked.value;
  if (screenText(`${value.name}\n${value.description}\n${value.persona}`)) {
    return interaction.reply({ content: `🚫 ${i18n.__("characters.review.sexual")}`, flags: EPHEMERAL });
  }

  // The review is a Claude call: a few seconds.
  await interaction.deferReply({ flags: EPHEMERAL });
  let verdict;
  try {
    verdict = await reviewCharacter(value);
  } catch (error) {
    // Fail closed: an unreviewed character is not saved.
    console.warn("[Characters] review failed:", (error as Error)?.message ?? error);
    return interaction.editReply({ content: `⚠️ ${i18n.__("characters.review.unavailable")}` });
  }
  if (verdict !== "ok") return interaction.editReply({ content: `🚫 ${i18n.__(`characters.review.${verdict}`)}` });

  let limit = 0;
  let saved;
  if (editingKey) {
    saved = await updateCustomCharacter(interaction.guildId, editingKey, value);
  } else {
    limit = characterLimits(await aiAccess(interaction.user.id, interaction.guildId)).customCharacters;
    saved = await createCustomCharacter(interaction.guildId, value, interaction.user.id, limit);
  }
  if (!saved.ok) {
    return interaction.editReply({ content: `⚠️ ${i18n.__mf(`characters.manage.${saved.reason}`, { limit, name: safeText(value.name, 32) })}` });
  }
  const done = i18n.__mf(editingKey ? "characters.manage.updated" : "characters.manage.created", { name: safeText(saved.character.name, 32) });
  return interaction.editReply({
    components: [new TextDisplayBuilder().setContent(`✅ ${done}`), infoCard(saved.character)],
    flags: V2,
    allowedMentions: { parse: [] }
  });
}

async function confirmDelete(interaction: ButtonInteraction<"cached">, key: string) {
  if (!isManager(interaction)) return interaction.reply({ content: `🔒 ${i18n.__("characters.manage.needManageServer")}`, flags: EPHEMERAL });
  const character = await findCharacter(interaction.guildId, key);
  const deleted = character && !character.builtin ? await deleteCustomCharacter(interaction.guildId, key) : false;
  const text = deleted
    ? `🗑️ ${i18n.__mf("characters.manage.deleted", { name: safeText(character!.name, 32) })}`
    : `❓ ${i18n.__("characters.gone")}`;
  return interaction.update({ components: [notice(text)] });
}
