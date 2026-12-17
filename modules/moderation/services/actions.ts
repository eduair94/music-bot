import { type ChatInputCommandInteraction, type Guild, type GuildMember, MessageFlags, type User } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { localeForGuild } from "../../../utils/guildLocale";
import { i18n, runWithLocale } from "../../../utils/i18n";
import { noteRefusal } from "../../../services/telemetry/events";
import { auditReason, type MemberAction } from "./caseLogic";
import { actionName, caseCard, memberDmCard, NO_MENTIONS, V2 } from "./cards";
import { activeWarnings, type CaseRecord, closePendingBans, createCase, updateCase } from "./cases";
import { getModerationSettings, type ModerationSettings } from "./config";
import { escalationFor, type EscalationRule } from "./escalationLogic";
import {
  botMember,
  discordError,
  hierarchyCheck,
  hierarchyMessage,
  type ModPermission,
  moderatorRefusal,
  permissionName,
  requireBotPermissions
} from "./guards";
import { postCase } from "./modLog";

/**
 * The one path every member action takes (ban, unban, kick, timeout,
 * untimeout, warn, note): checks → DM → the action on Discord → the case →
 * the mod-log post → the reply. Warnings then run the escalation rules.
 * Commands only read their options and call `moderate`.
 */

interface ActionRule {
  /** What both the moderator and (when `botActs`) the bot need. */
  permission: ModPermission;
  /** Discord performs it: the bot needs the permission and must outrank the member. */
  botActs: boolean;
  /** Only members of the server (kick, timeout…); a ban or a note also takes someone who left. */
  needsMember: boolean;
  /** Skip the role hierarchy (lifting a ban, writing a note). */
  noHierarchy?: boolean;
  /** Reply privately: the member must not see it. */
  private?: boolean;
}

const RULES: Readonly<Record<MemberAction, ActionRule>> = {
  ban: { permission: "BanMembers", botActs: true, needsMember: false },
  unban: { permission: "BanMembers", botActs: true, needsMember: false, noHierarchy: true },
  kick: { permission: "KickMembers", botActs: true, needsMember: true },
  timeout: { permission: "ModerateMembers", botActs: true, needsMember: true },
  untimeout: { permission: "ModerateMembers", botActs: true, needsMember: true },
  warn: { permission: "ModerateMembers", botActs: false, needsMember: true },
  note: { permission: "ModerateMembers", botActs: false, needsMember: false, noHierarchy: true, private: true }
};

export interface ModerationRequest {
  action: MemberAction;
  user: User;
  /** The user as a member of this server, or null when they are not in it. */
  member: GuildMember | null;
  reason: string | null;
  durationMs?: number | null;
  /** Ban only: delete this many seconds of their messages. */
  deleteMessageSeconds?: number;
}

/** The part of an action Discord performs; shared by commands, escalation and the temporary-ban sweep. */
export async function performAction(
  guild: Guild,
  action: MemberAction,
  user: User,
  member: GuildMember | null,
  options: { audit: string; durationMs?: number | null; deleteMessageSeconds?: number }
): Promise<void> {
  switch (action) {
    case "ban":
      await guild.bans.create(user.id, { reason: options.audit, deleteMessageSeconds: options.deleteMessageSeconds ?? 0 });
      return;
    case "unban":
      await guild.bans.remove(user.id, options.audit);
      return;
    case "kick":
      await member!.kick(options.audit);
      return;
    case "timeout":
      await member!.timeout(options.durationMs!, options.audit);
      return;
    case "untimeout":
      await member!.timeout(null, options.audit);
      return;
    default:
      // Warnings and notes live only in the cases.
      return;
  }
}

/** Sends the member a DM about the action; false when their DMs are closed. */
async function notifyMember(
  guild: Guild,
  user: User,
  action: "ban" | "kick" | "timeout" | "warn",
  details: { reason: string | null; until: Date | null; warnings?: number }
): Promise<boolean> {
  try {
    const locale = await localeForGuild(guild);
    const card = runWithLocale(locale, () => memberDmCard(action, { server: guild.name, ...details }));
    await user.send({ components: [card], flags: V2, allowedMentions: NO_MENTIONS });
    return true;
  } catch {
    return false;
  }
}

/** Whether the user is banned here. */
async function isBanned(guild: Guild, userId: string): Promise<boolean> {
  try {
    await guild.bans.fetch({ user: userId, force: true });
    return true;
  } catch {
    return false;
  }
}

async function refuse(interaction: ChatInputCommandInteraction<"cached">, code: string, content: string): Promise<unknown> {
  noteRefusal(interaction, `moderation:${code}`);
  return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
}

/** The refusal for this request before anything happens, or null to go ahead. Throws MissingPermissionsException for the bot. */
async function preflight(interaction: ChatInputCommandInteraction<"cached">, request: ModerationRequest): Promise<{ code: string; content: string } | null> {
  const { action, user, member } = request;
  const rule = RULES[action];
  const guild = interaction.guild;

  const notAllowed = moderatorRefusal(interaction, rule.permission);
  if (notAllowed) return { code: "permission", content: notAllowed };

  const me = await botMember(guild);
  if (rule.botActs) requireBotPermissions(me, [rule.permission]);

  const userMention = `<@${user.id}>`;
  if (rule.needsMember && !member) return { code: "notMember", content: `❌ ${i18n.__mf("moderation.refuse.notMember", { user: userMention })}` };

  if (!rule.noHierarchy) {
    const refusal = hierarchyCheck(guild, interaction.member, me, user, member, { botActs: rule.botActs, isTimeout: action === "timeout" });
    if (refusal) return { code: refusal, content: hierarchyMessage(refusal, user) };
  }

  if (action === "ban" && !member && (await isBanned(guild, user.id))) {
    return { code: "alreadyBanned", content: `❌ ${i18n.__mf("moderation.refuse.alreadyBanned", { user: userMention, command: mention("mod", "unban") })}` };
  }
  if (action === "unban" && !(await isBanned(guild, user.id))) {
    return { code: "notBanned", content: `❌ ${i18n.__mf("moderation.refuse.notBanned", { user: userMention })}` };
  }
  if (action === "untimeout" && !member?.isCommunicationDisabled()) {
    return { code: "notTimedOut", content: `❌ ${i18n.__mf("moderation.refuse.notTimedOut", { user: userMention })}` };
  }
  return null;
}

/** Runs a moderator's action from a slash command. */
export async function moderate(interaction: ChatInputCommandInteraction<"cached">, request: ModerationRequest): Promise<unknown> {
  const refused = await preflight(interaction, request);
  if (refused) return refuse(interaction, refused.code, refused.content);

  const { action, user, member, reason } = request;
  const guild = interaction.guild;
  const rule = RULES[action];
  // Mongo and Discord both follow: acknowledge before Discord's 3-second deadline.
  await interaction.deferReply(rule.private ? { flags: MessageFlags.Ephemeral } : {});

  let settings: ModerationSettings;
  try {
    settings = await getModerationSettings(guild.id);
  } catch (error) {
    console.error("[Moderation] Settings read failed:", error);
    return interaction.editReply({ content: `⚠️ ${i18n.__("moderation.refuse.unavailable")}` });
  }

  const now = Date.now();
  const durationMs = request.durationMs ?? null;
  const until = durationMs ? new Date(now + durationMs) : null;
  const notes: string[] = [];

  // Ban and kick: the DM goes first, since afterwards the bot shares no server with them.
  let dmSent = false;
  const dmBefore = (action === "ban" || action === "kick") && settings.dmMembers && member !== null;
  if (dmBefore) dmSent = await notifyMember(guild, user, action, { reason, until });

  try {
    await performAction(guild, action, user, member, {
      audit: auditReason(interaction.user.username, reason),
      durationMs,
      deleteMessageSeconds: request.deleteMessageSeconds
    });
  } catch (error) {
    console.warn(`[Moderation] ${action} of ${user.id} in ${guild.id} failed:`, discordError(error));
    noteRefusal(interaction, "moderation:discordRefused");
    return interaction.editReply({ content: `⚠️ ${i18n.__mf("moderation.refuse.failed", { error: discordError(error) })}`, allowedMentions: NO_MENTIONS });
  }

  let warnings: number | undefined;
  let entry: CaseRecord;
  try {
    if (action === "ban" || action === "unban") await closePendingBans(guild.id, user.id);
    entry = await createCase({
      guildId: guild.id,
      action,
      targetId: user.id,
      targetName: user.username,
      moderatorId: interaction.user.id,
      reason,
      durationMs,
      expiresAt: until,
      pending: action === "ban" && until !== null,
      botId: interaction.client.user.id,
      dmSent
    });
    if (action === "warn") warnings = await activeWarnings(guild.id, user.id);
  } catch (error) {
    console.error(`[Moderation] Could not record the ${action} of ${user.id} in ${guild.id}:`, error);
    return interaction.editReply({ content: `⚠️ ${i18n.__("moderation.result.notRecorded")}` });
  }

  // Timeout and warning: the DM follows the action, so a refused action sends none.
  const dmAfter = (action === "timeout" || action === "warn") && settings.dmMembers;
  if (dmAfter) dmSent = await notifyMember(guild, user, action, { reason, until, warnings });
  if (dmAfter && dmSent) {
    void updateCase(guild.id, entry.number, { dmSent }).catch((error) => console.warn(`[Moderation] Could not mark the DM of case #${entry.number}:`, discordError(error)));
  }
  if ((dmBefore || dmAfter) && !dmSent) notes.push(`-# ${i18n.__("moderation.result.dmFailed")}`);

  const logProblem = await postCase(guild, settings, entry);
  if (logProblem) notes.push(`-# ${i18n.__mf("moderation.result.logFailed", { problem: logProblem })}`);

  if (action === "warn" && warnings !== undefined) {
    notes.unshift(i18n.__mf("moderation.result.warnings", { count: warnings }));
    const escalation = settings.escalationEnabled ? escalationFor(settings.escalationRules, warnings) : null;
    if (escalation && member) notes.push(await escalate(guild, member, warnings, escalation, entry, settings));
  }

  return interaction.editReply({ components: [caseCard(entry, notes)], flags: V2, allowedMentions: NO_MENTIONS });
}

const ESCALATION_PERMISSION: Record<EscalationRule["action"], ModPermission> = {
  timeout: "ModerateMembers",
  kick: "KickMembers",
  ban: "BanMembers"
};

/**
 * Applies the escalation rule a warning reached, as the bot. Returns the line
 * for the moderator's reply: what happened, or why it could not.
 */
async function escalate(guild: Guild, member: GuildMember, count: number, rule: EscalationRule, cause: CaseRecord, settings: ModerationSettings): Promise<string> {
  const action = rule.action;
  const name = actionName(action).toLowerCase();
  const failed = (problem: string) => `⚠️ ${i18n.__mf("moderation.result.escalationFailed", { count, action: name, problem })}`;

  const me = await botMember(guild);
  const permission = ESCALATION_PERMISSION[action];
  if (!me.permissions.has(permission)) return failed(i18n.__mf("router.missingPermissions", { permissions: permissionName(permission) }));
  const refusal = hierarchyCheck(guild, me, me, member.user, member, { botActs: true, isTimeout: action === "timeout" });
  // The bot is its own "moderator" here, so "moderatorRank" means the same as "botRank".
  if (refusal) return failed(hierarchyMessage(refusal === "moderatorRank" ? "botRank" : refusal, member.user));

  const locale = await localeForGuild(guild);
  // Stored once, in the server's language: everyone reads the same case.
  const reason = runWithLocale(locale, () => i18n.__mf("moderation.result.escalationReason", { count }));
  const durationMs = rule.durationMs ?? null;
  const until = durationMs ? new Date(Date.now() + durationMs) : null;

  let dmSent = false;
  if (settings.dmMembers && action !== "timeout") dmSent = await notifyMember(guild, member.user, action, { reason, until });
  try {
    await performAction(guild, action, member.user, member, { audit: auditReason(me.user.username, reason), durationMs });
  } catch (error) {
    return failed(discordError(error));
  }
  if (settings.dmMembers && action === "timeout") dmSent = await notifyMember(guild, member.user, action, { reason, until });

  try {
    if (action === "ban") await closePendingBans(guild.id, member.id);
    const entry = await createCase({
      guildId: guild.id,
      action,
      targetId: member.id,
      targetName: member.user.username,
      moderatorId: me.id,
      reason,
      durationMs,
      expiresAt: until,
      pending: action === "ban" && until !== null,
      botId: me.id,
      dmSent,
      auto: true,
      causeCase: cause.number
    });
    await postCase(guild, settings, entry);
    return `${i18n.__mf("moderation.result.escalated", { count, action: name, number: entry.number })}`;
  } catch (error) {
    console.error(`[Moderation] Could not record the escalation of ${member.id} in ${guild.id}:`, error);
    return `⚠️ ${i18n.__("moderation.result.notRecorded")}`;
  }
}
