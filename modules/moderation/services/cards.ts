import { ButtonBuilder, ButtonStyle, ContainerBuilder, escapeMarkdown, MessageFlags, TimestampStyles, time } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { truncate } from "../../../utils/format";
import { i18n } from "../../../utils/i18n";
import { ACTION_ACCENT, ACTION_EMOJI, type CaseAction, CASES_PER_PAGE } from "./caseLogic";
import type { CaseRecord } from "./cases";
import type { ModerationSettings } from "./config";
import { formatDuration } from "./durationLogic";
import type { EscalationRule } from "./escalationLogic";
import type { LockdownTarget } from "./lockdownLogic";

/**
 * The module's Components V2 cards: a case (reply, mod-log post, /mod case),
 * the case list, the DM a member gets, the settings. Built in the locale the
 * caller runs in (the router's for replies, the server's for mod-log posts).
 */

export const V2 = MessageFlags.IsComponentsV2;
export const NO_MENTIONS = { parse: [] as never[] };
/** Bypass's own accent, for cards that aren't about one action. */
export const ACCENT = 0xf8aa2a;

export function actionName(action: CaseAction): string {
  return i18n.__(`moderation.action.${action}`);
}

function userLine(id: string, name: string | null): string {
  return name ? `<@${id}> · ${escapeMarkdown(name)} · \`${id}\`` : `<@${id}> · \`${id}\``;
}

function reasonText(reason: string | null, max = 1000): string {
  return reason ? escapeMarkdown(truncate(reason, max)) : `*${i18n.__("moderation.card.noReason")}*`;
}

/** One case, as posted in the mod log and shown by /mod case. `notes` go under it (DM failed, escalation…). */
export function caseCard(entry: CaseRecord, notes: string[] = []): ContainerBuilder {
  const lines = [`### ${ACTION_EMOJI[entry.action]} ${i18n.__mf("moderation.card.title", { action: actionName(entry.action), number: entry.number })}`];
  if (entry.targetId) lines.push(`**${i18n.__("moderation.card.member")}:** ${userLine(entry.targetId, entry.targetName)}`);
  if (entry.scope) lines.push(`**${i18n.__("moderation.card.paused")}:** ${i18n.__(`moderation.lockdown.what.${entry.scope}`)}`);
  const auto = entry.auto ? ` (${i18n.__("moderation.card.automatic")})` : "";
  lines.push(`**${i18n.__("moderation.card.moderator")}:** <@${entry.moderatorId}>${auto}`);
  const reason = reasonText(entry.reason);
  lines.push(`**${i18n.__("moderation.card.reason")}:** ${entry.voided ? `~~${reason}~~` : reason}`);
  if (entry.durationMs) {
    const ends = entry.expiresAt ? ` · ${i18n.__mf("moderation.card.ends", { when: time(entry.expiresAt, TimestampStyles.RelativeTime) })}` : "";
    lines.push(`**${i18n.__("moderation.card.duration")}:** ${formatDuration(entry.durationMs)}${ends}`);
  } else if (entry.action === "ban") {
    lines.push(`**${i18n.__("moderation.card.duration")}:** ${i18n.__("moderation.card.permanent")}`);
  }
  if (entry.causeCase) lines.push(`-# ${i18n.__mf("moderation.card.cause", { number: entry.causeCase })}`);
  if (entry.voided) lines.push(`-# ${i18n.__("moderation.card.voided")}`);
  if (entry.editedBy) lines.push(`-# ${i18n.__mf("moderation.card.edited", { user: `<@${entry.editedBy}>` })}`);
  lines.push(`-# ${time(entry.createdAt, TimestampStyles.LongDateShortTime)}`);
  const container = new ContainerBuilder()
    .setAccentColor(ACTION_ACCENT[entry.action])
    .addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  if (notes.length) {
    container.addSeparatorComponents((s) => s).addTextDisplayComponents((t) => t.setContent(notes.join("\n")));
  }
  return container;
}

/** The private message a member gets about an action on them. */
export function memberDmCard(
  action: "ban" | "kick" | "timeout" | "warn",
  details: { server: string; reason: string | null; until: Date | null; warnings?: number }
): ContainerBuilder {
  const server = escapeMarkdown(details.server);
  const until = details.until ? time(details.until, TimestampStyles.LongDateShortTime) : "";
  const key = action === "ban" && details.until ? "tempBan" : action;
  const lines = [`### ${ACTION_EMOJI[action]} ${i18n.__mf(`moderation.dm.${key}`, { server, until })}`];
  lines.push(i18n.__mf("moderation.dm.reason", { reason: reasonText(details.reason) }));
  if (action === "warn" && details.warnings) lines.push(`-# ${i18n.__mf("moderation.dm.warnings", { count: details.warnings })}`);
  return new ContainerBuilder().setAccentColor(ACTION_ACCENT[action]).addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
}

/** A one-line card for plain outcomes (lockdown done, settings saved). */
export function noticeCard(text: string, accent: number = ACCENT): ContainerBuilder {
  return new ContainerBuilder().setAccentColor(accent).addTextDisplayComponents((t) => t.setContent(text));
}

export interface CaseListView {
  /** The member whose cases these are; null = the whole server. */
  target: { id: string; name: string } | null;
  cases: CaseRecord[];
  total: number;
  page: number;
  summary?: Partial<Record<CaseAction, number>>;
}

/** Custom id of a case-list page: `moderation:cases:<user id | all>:<page>`. */
export function casesCustomId(targetId: string | null, page: number): string {
  return `moderation:cases:${targetId ?? "all"}:${page}`;
}

/** /mod cases: a page of cases, newest first, with page buttons. */
export function caseListCard(view: CaseListView): ContainerBuilder {
  const { target, cases, total, page } = view;
  const title = target ? i18n.__mf("moderation.cases.title", { user: escapeMarkdown(target.name) }) : i18n.__("moderation.cases.titleServer");
  const lines = [`### 📋 ${title}`];
  if (target && view.summary) {
    const n = (action: CaseAction) => view.summary?.[action] ?? 0;
    lines.push(`-# ${i18n.__mf("moderation.cases.summary", { warn: n("warn"), timeout: n("timeout"), kick: n("kick"), ban: n("ban"), note: n("note") })}`);
  }
  if (!cases.length) {
    lines.push(target ? i18n.__mf("moderation.cases.emptyUser", { user: `<@${target.id}>` }) : i18n.__("moderation.cases.empty"));
  }
  for (const entry of cases) {
    const who = !target && entry.targetId ? ` · <@${entry.targetId}>` : "";
    const head = `**#${entry.number}** ${ACTION_EMOJI[entry.action]} ${actionName(entry.action)}${who} · ${time(entry.createdAt, TimestampStyles.ShortDate)} · ${i18n.__mf("moderation.cases.by", { user: `<@${entry.moderatorId}>` })}`;
    const reason = reasonText(entry.reason, 90);
    lines.push(entry.voided ? `~~${head}~~` : head, `> ${entry.voided ? `~~${reason}~~` : reason}`);
  }
  const pages = Math.max(1, Math.ceil(total / CASES_PER_PAGE));
  if (total > 0) lines.push(`-# ${i18n.__mf("moderation.cases.page", { page: page + 1, pages, total })}`);

  const container = new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  if (pages > 1) {
    const targetId = target?.id ?? null;
    container.addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder()
          .setCustomId(casesCustomId(targetId, page - 1))
          .setLabel(i18n.__("moderation.cases.previous"))
          .setEmoji("◀️")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page <= 0),
        new ButtonBuilder()
          .setCustomId(casesCustomId(targetId, page + 1))
          .setLabel(i18n.__("moderation.cases.next"))
          .setEmoji("▶️")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page >= pages - 1)
      )
    );
  }
  return container;
}

function ruleText(rule: EscalationRule): string {
  const action = actionName(rule.action).toLowerCase();
  return rule.durationMs
    ? i18n.__mf("moderation.config.ruleFor", { warnings: rule.warnings, action, duration: formatDuration(rule.durationMs) })
    : i18n.__mf("moderation.config.rule", { warnings: rule.warnings, action });
}

/** /mod config: the server's moderation settings. */
export function configCard(settings: ModerationSettings, note?: string): ContainerBuilder {
  const onOff = (on: boolean) => i18n.__(on ? "moderation.config.on" : "moderation.config.off");
  const lines = [`### 🛡️ ${i18n.__("moderation.config.title")}`];
  if (note) lines.push(note);
  lines.push(
    `**${i18n.__("moderation.config.logChannel")}:** ${settings.logChannelId ? `<#${settings.logChannelId}>` : i18n.__("moderation.config.noLog")}`,
    `**${i18n.__("moderation.config.dm")}:** ${onOff(settings.dmMembers)}`
  );
  if (!settings.escalationEnabled || !settings.escalationRules.length) {
    lines.push(`**${i18n.__("moderation.config.escalation")}:** ${i18n.__("moderation.config.escalationOff")}`);
  } else {
    const suffix = settings.defaultRules ? ` (${i18n.__("moderation.config.defaultRules")})` : "";
    lines.push(`**${i18n.__("moderation.config.escalation")}:**${suffix}`, ...settings.escalationRules.map((rule) => `- ${ruleText(rule)}`));
  }
  lines.push(`-# ${i18n.__mf("moderation.config.help", { command: mention("mod", "config") })}`);
  return new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
}

/** "Invites and DMs paused until …" / "… are open again." */
export function lockdownText(on: boolean, target: LockdownTarget, until: Date | null): string {
  const what = i18n.__(`moderation.lockdown.what.${target}`);
  return on && until
    ? i18n.__mf("moderation.lockdown.on", { what, until: time(until, TimestampStyles.LongDateShortTime) })
    : i18n.__mf("moderation.lockdown.off", { what });
}
