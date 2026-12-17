import { type ChatInputCommandInteraction, type GuildBasedChannel, MessageFlags, type User } from "discord.js";
import { type ComponentInteraction, isButton } from "../../../structs/componentRouter";
import { noteRefusal } from "../../../services/telemetry/events";
import { withTimeout } from "../../../services/growth/logic";
import { i18n } from "../../../utils/i18n";
import { clampPage, countsAsWarning, REASON_MAX } from "./caseLogic";
import { actionName, caseCard, caseListCard, configCard, NO_MENTIONS, V2 } from "./cards";
import { caseSummary, findCase, listCases, updateCase } from "./cases";
import { getModerationSettings, type ModerationSettingsChange, updateModerationSettings } from "./config";
import { parseEscalation } from "./escalationLogic";
import { botMember, missingChannelPermissions, moderatorRefusal } from "./guards";
import { refreshLoggedCase } from "./modLog";

/**
 * The read-and-edit side of moderation: /mod cases (with page buttons),
 * /mod case (view, new reason, void a warning) and /mod config. All private
 * replies: case histories and notes are for moderators only.
 */

const EPHEMERAL = MessageFlags.Ephemeral;
const READ_TIMEOUT_MS = 8000;

async function refuse(interaction: ChatInputCommandInteraction<"cached">, code: string, content: string): Promise<unknown> {
  noteRefusal(interaction, `moderation:${code}`);
  return interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_MENTIONS });
}

async function renderCases(guildId: string, target: { id: string; name: string } | null, page: number) {
  const first = await listCases(guildId, target?.id ?? null, Math.max(0, page));
  const clamped = clampPage(page, first.total);
  const { cases, total } = clamped === page ? first : await listCases(guildId, target?.id ?? null, clamped);
  const summary = target ? await caseSummary(guildId, target.id) : undefined;
  return caseListCard({ target, cases, total, page: clamped, summary });
}

/** /mod cases [user] */
export async function showCases(interaction: ChatInputCommandInteraction<"cached">, user: User | null): Promise<unknown> {
  const notAllowed = moderatorRefusal(interaction, "ModerateMembers");
  if (notAllowed) return refuse(interaction, "permission", notAllowed);
  await interaction.deferReply({ flags: EPHEMERAL });
  const card = await withTimeout(
    renderCases(interaction.guildId, user ? { id: user.id, name: user.username } : null, 0).catch((error) => {
      console.error("[Moderation] Case list failed:", error);
      return null;
    }),
    READ_TIMEOUT_MS,
    null
  );
  if (!card) return interaction.editReply({ content: `⚠️ ${i18n.__("moderation.refuse.unavailable")}` });
  return interaction.editReply({ components: [card], flags: V2, allowedMentions: NO_MENTIONS });
}

/** `moderation:cases:<user id | all>:<page>` — the page buttons of /mod cases. */
export async function handleComponent(interaction: ComponentInteraction, args: string[]): Promise<unknown> {
  const [kind, targetArg, pageArg] = args;
  if (kind !== "cases" || !isButton(interaction) || !interaction.inCachedGuild()) return;
  const notAllowed = moderatorRefusal(interaction, "ModerateMembers");
  if (notAllowed) return interaction.reply({ content: notAllowed, flags: EPHEMERAL });

  let target: { id: string; name: string } | null = null;
  if (targetArg && targetArg !== "all") {
    const user = await interaction.client.users.fetch(targetArg).catch(() => null);
    target = { id: targetArg, name: user?.username ?? targetArg };
  }
  await interaction.deferUpdate();
  const card = await renderCases(interaction.guildId, target, Number(pageArg) || 0).catch((error) => {
    console.error("[Moderation] Case list page failed:", error);
    return null;
  });
  if (!card) return interaction.followUp({ content: `⚠️ ${i18n.__("moderation.refuse.unavailable")}`, flags: EPHEMERAL });
  return interaction.editReply({ components: [card], allowedMentions: NO_MENTIONS });
}

/** /mod case <number> [reason] [void] */
export async function showOrEditCase(
  interaction: ChatInputCommandInteraction<"cached">,
  request: { number: number; reason: string | null; voidWarning: boolean }
): Promise<unknown> {
  const notAllowed = moderatorRefusal(interaction, "ModerateMembers");
  if (notAllowed) return refuse(interaction, "permission", notAllowed);
  await interaction.deferReply({ flags: EPHEMERAL });

  try {
    const entry = await findCase(interaction.guildId, request.number);
    if (!entry) {
      noteRefusal(interaction, "moderation:caseNotFound");
      return interaction.editReply({ content: `❌ ${i18n.__mf("moderation.refuse.caseNotFound", { number: request.number })}` });
    }
    if (!request.reason && !request.voidWarning) {
      return interaction.editReply({ components: [caseCard(entry)], flags: V2, allowedMentions: NO_MENTIONS });
    }
    if (request.voidWarning && entry.action !== "warn") {
      noteRefusal(interaction, "moderation:voidOnlyWarnings");
      return interaction.editReply({
        content: `❌ ${i18n.__mf("moderation.refuse.voidOnlyWarnings", { number: entry.number, action: actionName(entry.action).toLowerCase() })}`
      });
    }
    if (request.voidWarning && !request.reason && !countsAsWarning(entry)) {
      noteRefusal(interaction, "moderation:alreadyVoided");
      return interaction.editReply({ content: `ℹ️ ${i18n.__mf("moderation.refuse.alreadyVoided", { number: entry.number })}` });
    }

    const change: Parameters<typeof updateCase>[2] = {};
    if (request.reason) Object.assign(change, { reason: request.reason.slice(0, REASON_MAX), editedBy: interaction.user.id });
    if (request.voidWarning) change.voided = true;
    const updated = await updateCase(interaction.guildId, entry.number, change);
    if (!updated) throw new Error(`case #${entry.number} vanished during the edit`);
    await refreshLoggedCase(interaction.guild, updated);

    const note = request.voidWarning
      ? i18n.__mf("moderation.case.voided", { number: updated.number })
      : i18n.__mf("moderation.case.updated", { number: updated.number });
    return interaction.editReply({ components: [caseCard(updated, [`✅ ${note}`])], flags: V2, allowedMentions: NO_MENTIONS });
  } catch (error) {
    console.error("[Moderation] /mod case failed:", error);
    return interaction.editReply({ content: `⚠️ ${i18n.__("moderation.refuse.unavailable")}` });
  }
}

/** /mod config [log_channel] [log_off] [dm_members] [escalation] — no options shows the settings. */
export async function configure(
  interaction: ChatInputCommandInteraction<"cached">,
  request: { logChannel: GuildBasedChannel | null; logOff: boolean | null; dmMembers: boolean | null; escalation: string | null }
): Promise<unknown> {
  const notAllowed = moderatorRefusal(interaction, "ManageGuild");
  if (notAllowed) return refuse(interaction, "permission", notAllowed);

  const change: ModerationSettingsChange = {};
  if (request.logChannel) {
    if (!request.logChannel.isTextBased()) return refuse(interaction, "logChannelType", `❌ ${i18n.__("moderation.refuse.logChannelType")}`);
    const missing = missingChannelPermissions(await botMember(interaction.guild), request.logChannel);
    if (missing.length) {
      return refuse(
        interaction,
        "logChannelPermissions",
        `🔒 ${i18n.__mf("moderation.refuse.logChannelPermissions", { channel: `<#${request.logChannel.id}>`, permissions: missing.join(", ") })}`
      );
    }
    change.logChannelId = request.logChannel.id;
  } else if (request.logOff) {
    change.logChannelId = null;
  }
  if (request.dmMembers !== null) change.dmMembers = request.dmMembers;

  const escalation = request.escalation?.trim().toLowerCase();
  if (escalation === "off" || escalation === "none") {
    change.escalationEnabled = false;
  } else if (escalation === "default" || escalation === "reset") {
    change.escalationEnabled = true;
    change.escalationRules = null;
  } else if (request.escalation?.trim()) {
    const parsed = parseEscalation(request.escalation);
    if (!parsed.ok) {
      const text = i18n.__mf(`moderation.config.escalationError.${parsed.error}`, { entry: parsed.entry ?? "" });
      return refuse(interaction, "escalationSyntax", `❌ ${text}`);
    }
    change.escalationEnabled = parsed.rules.length > 0;
    change.escalationRules = parsed.rules.length ? parsed.rules : null;
  }

  await interaction.deferReply({ flags: EPHEMERAL });
  try {
    const changed = Object.keys(change).length > 0;
    const settings = changed ? await updateModerationSettings(interaction.guildId, change) : await getModerationSettings(interaction.guildId);
    const note = changed ? `✅ ${i18n.__("moderation.config.saved")}` : undefined;
    return interaction.editReply({ components: [configCard(settings, note)], flags: V2, allowedMentions: NO_MENTIONS });
  } catch (error) {
    console.error("[Moderation] /mod config failed:", error);
    return interaction.editReply({ content: `⚠️ ${i18n.__("moderation.refuse.unavailable")}` });
  }
}
