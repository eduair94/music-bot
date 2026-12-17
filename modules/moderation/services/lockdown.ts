import { type ChatInputCommandInteraction, MessageFlags, Routes } from "discord.js";
import { noteRefusal } from "../../../services/telemetry/events";
import { i18n } from "../../../utils/i18n";
import { auditReason } from "./caseLogic";
import { caseCard, lockdownText, NO_MENTIONS, V2 } from "./cards";
import { createCase } from "./cases";
import { getModerationSettings } from "./config";
import { botMember, discordError, moderatorRefusal, requireBotPermissions } from "./guards";
import { lockdownActive, lockdownPayload, type LockdownTarget } from "./lockdownLogic";
import { postCase } from "./modLog";

/**
 * /mod lockdown on|off: Discord's security actions that pause invites and
 * DMs between members who aren't friends (the same switches as Server
 * Settings → Security Actions). Discord ends them on its own, so there is no
 * timer to keep; the case records it.
 */
export async function runLockdown(
  interaction: ChatInputCommandInteraction<"cached">,
  request: { on: boolean; target: LockdownTarget; durationMs: number; reason: string | null }
): Promise<unknown> {
  const notAllowed = moderatorRefusal(interaction, "ManageGuild");
  if (notAllowed) {
    noteRefusal(interaction, "moderation:permission");
    return interaction.reply({ content: notAllowed, flags: MessageFlags.Ephemeral });
  }
  const guild = interaction.guild;
  requireBotPermissions(await botMember(guild), ["ManageGuild"]);

  const now = Date.now();
  const current = guild.incidentsData ?? null;
  if (!request.on && !lockdownActive(current, now)) {
    noteRefusal(interaction, "moderation:nothingToLift");
    return interaction.reply({ content: `ℹ️ ${i18n.__("moderation.refuse.nothingToLift")}`, flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply();
  const body = lockdownPayload({ on: request.on, target: request.target, durationMs: request.durationMs, now, current });
  try {
    await interaction.client.rest.put(Routes.guildIncidentActions(guild.id), {
      body,
      reason: auditReason(interaction.user.username, request.reason)
    });
  } catch (error) {
    console.warn(`[Moderation] Lockdown in ${guild.id} failed:`, discordError(error));
    noteRefusal(interaction, "moderation:discordRefused");
    return interaction.editReply({ content: `⚠️ ${i18n.__mf("moderation.refuse.failed", { error: discordError(error) })}` });
  }

  // The field this request set (the other one may hold an older pause it kept).
  const set = request.target === "dms" ? body.dms_disabled_until : body.invites_disabled_until;
  const until = request.on && set ? new Date(set) : null;
  const headline = `${request.on ? "🔒" : "🔓"} ${lockdownText(request.on, request.target, until)}`;
  const notes = request.on ? [headline, `-# ${i18n.__("moderation.lockdown.explain")}`] : [headline];

  try {
    const entry = await createCase({
      guildId: guild.id,
      action: request.on ? "lockdown" : "unlock",
      targetId: null,
      targetName: null,
      scope: request.target,
      moderatorId: interaction.user.id,
      reason: request.reason,
      durationMs: until ? until.getTime() - now : null,
      expiresAt: until,
      botId: interaction.client.user.id
    });
    const settings = await getModerationSettings(guild.id);
    const logProblem = await postCase(guild, settings, entry);
    if (logProblem) notes.push(`-# ${i18n.__mf("moderation.result.logFailed", { problem: logProblem })}`);
    return interaction.editReply({ components: [caseCard(entry, notes)], flags: V2, allowedMentions: NO_MENTIONS });
  } catch (error) {
    console.error(`[Moderation] Could not record the lockdown in ${guild.id}:`, error);
    return interaction.editReply({ content: `${headline}\n-# ${i18n.__("moderation.result.notRecorded")}`, allowedMentions: NO_MENTIONS });
  }
}
