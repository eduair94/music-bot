import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  ModalBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle
} from "discord.js";
import { safeText, truncate } from "../../../utils/format";
import { i18n } from "../../../utils/i18n";
import type { IServerTicket, ITicketEvent } from "../models/ServerTicket";
import type { ITicketReason } from "../models/TicketConfig";
import { MAX_CLOSE_REASON, ticketNumber } from "./ticketRules";

/**
 * The ticket cards (Components V2) in the active locale: the panel members
 * open tickets from, the welcome card inside a ticket, the closed card, and
 * the log channel's one-line records. Callers wrap public ones in the
 * server's language.
 */

export const ACCENT = 0x5865f2;
const CLAIMED_ACCENT = 0x57f287;
const CLOSED_ACCENT = 0x99aab5;
const DELETED_ACCENT = 0xed4245;

const unix = (date: Date) => Math.floor(date.getTime() / 1000);

export type CardTicket = Pick<IServerTicket, "number" | "openerId" | "reasonLabel" | "claimedBy" | "openedAt" | "closedBy" | "closeReason" | "closedAt"> & {
  id: string;
};

export function cardTicket(doc: IServerTicket): CardTicket {
  return { ...doc, id: String(doc._id) };
}

// ----------------------------------------------------------------- panel

export interface PanelCopy {
  title: string | null;
  text: string | null;
  reasons: readonly ITicketReason[];
}

/** The panel: a button, or a menu of the server's reasons when it has some. */
export function renderPanel(panel: PanelCopy): ContainerBuilder {
  const title = panel.title?.trim() || i18n.__("tickets.panel.defaultTitle");
  const text = panel.text?.trim() || i18n.__("tickets.panel.defaultText");
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((t) => t.setContent([`### 🎫 ${safeText(title, 100)}`, truncate(text, 1500)].join("\n")));
  if (panel.reasons.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId("tickets:reason")
      .setPlaceholder(i18n.__("tickets.panel.pick"))
      .addOptions(
        panel.reasons.map((r) => ({
          label: truncate(r.label, 100),
          value: r.id,
          ...(r.description ? { description: truncate(r.description, 100) } : {}),
          emoji: "🎫"
        }))
      );
    return container.addActionRowComponents((row) => row.setComponents(menu));
  }
  return container.addActionRowComponents((row) =>
    row.setComponents(
      new ButtonBuilder().setCustomId("tickets:open").setEmoji("🎫").setLabel(i18n.__("tickets.panel.open")).setStyle(ButtonStyle.Primary)
    )
  );
}

// --------------------------------------------------------------- welcome

/** Inside a new ticket: who opened it and why, staff pinged, Close / Claim. */
export function renderWelcome(ticket: CardTicket, staffRoleIds: readonly string[]): ContainerBuilder {
  const lines = [
    `### 🎫 ${i18n.__mf("tickets.welcome.title", { number: ticketNumber(ticket.number) })}`,
    i18n.__mf("tickets.welcome.openedBy", { user: `<@${ticket.openerId}>`, time: `<t:${unix(ticket.openedAt)}:f>` })
  ];
  if (ticket.reasonLabel) lines.push(i18n.__mf("tickets.welcome.reason", { reason: safeText(ticket.reasonLabel, 100) }));
  const staff = staffRoleIds.map((id) => `<@&${id}>`).join(" ");
  const help = staff ? i18n.__mf("tickets.welcome.staffSoon", { staff }) : i18n.__("tickets.welcome.staffSoonNoRole");
  const container = new ContainerBuilder()
    .setAccentColor(ticket.claimedBy ? CLAIMED_ACCENT : ACCENT)
    .addTextDisplayComponents((t) => t.setContent(lines.join("\n")))
    .addTextDisplayComponents((t) => t.setContent(help));
  if (ticket.claimedBy) {
    container.addTextDisplayComponents((t) => t.setContent(`🙋 ${i18n.__mf("tickets.welcome.claimedBy", { user: `<@${ticket.claimedBy}>` })}`));
  }
  return container
    .addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder()
          .setCustomId(`tickets:close:${ticket.id}`)
          .setEmoji("🔒")
          .setLabel(i18n.__("tickets.button.close"))
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`tickets:claim:${ticket.id}`)
          .setEmoji("🙋")
          .setLabel(i18n.__("tickets.button.claim"))
          .setStyle(ButtonStyle.Success)
          .setDisabled(Boolean(ticket.claimedBy))
      )
    );
}

// ---------------------------------------------------------------- closed

/** Posted when the ticket closes: by whom, why, Reopen / Delete for staff. */
export function renderClosed(ticket: CardTicket): ContainerBuilder {
  const lines = [
    `### 🔒 ${i18n.__mf("tickets.closed.title", { number: ticketNumber(ticket.number) })}`,
    i18n.__mf("tickets.closed.by", { user: `<@${ticket.closedBy}>`, time: `<t:${unix(ticket.closedAt ?? new Date())}:R>` })
  ];
  if (ticket.closeReason) lines.push(i18n.__mf("tickets.closed.reason", { reason: safeText(ticket.closeReason, MAX_CLOSE_REASON) }));
  return new ContainerBuilder()
    .setAccentColor(CLOSED_ACCENT)
    .addTextDisplayComponents((t) => t.setContent(lines.join("\n")))
    .addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__("tickets.closed.hint")}`))
    .addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder()
          .setCustomId(`tickets:reopen:${ticket.id}`)
          .setEmoji("🔓")
          .setLabel(i18n.__("tickets.button.reopen"))
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`tickets:delete:${ticket.id}`)
          .setEmoji("🗑️")
          .setLabel(i18n.__("tickets.button.delete"))
          .setStyle(ButtonStyle.Danger)
      )
    );
}

/** A short public note in the ticket (reopened, claimed, member added…). */
export function renderNote(text: string): ContainerBuilder {
  return new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(text));
}

/** The optional reason asked for by the Close button. */
export function closeModal(ticketId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`tickets:closemodal:${ticketId}`)
    .setTitle(truncate(i18n.__("tickets.closeModal.title"), 45))
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("reason")
          .setLabel(truncate(i18n.__("tickets.closeModal.label"), 45))
          .setPlaceholder(truncate(i18n.__("tickets.closeModal.placeholder"), 100))
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(MAX_CLOSE_REASON)
          .setRequired(false)
      )
    );
}

// ------------------------------------------------------------------- log

const LOG_EMOJI: Record<ITicketEvent["action"], string> = {
  opened: "🎫",
  claimed: "🙋",
  closed: "🔒",
  reopened: "🔓",
  renamed: "✏️",
  added: "➕",
  removed: "➖",
  deleted: "🗑️"
};

/**
 * One record in the log channel: which ticket, what happened, who and when,
 * the detail (reason, new name, member), and a link while the ticket exists.
 */
export function renderLogEntry(
  ticket: Pick<IServerTicket, "number" | "openerId" | "reasonLabel"> & { guildId: string; channelId: string },
  event: ITicketEvent
): ContainerBuilder {
  const accent = event.action === "deleted" ? DELETED_ACCENT : event.action === "closed" ? CLOSED_ACCENT : ACCENT;
  const head = `${LOG_EMOJI[event.action]} **${i18n.__mf("tickets.welcome.title", { number: ticketNumber(ticket.number) })}** · ${i18n.__mf(
    `tickets.log.${event.action}`,
    { user: `<@${event.by}>` }
  )} · <t:${unix(event.at)}:f>`;
  const lines = [head];
  if (event.detail) lines.push(`> ${safeText(event.detail, 300)}`);
  const link = event.action === "deleted" ? "" : ` · https://discord.com/channels/${ticket.guildId}/${ticket.channelId}`;
  const reason = ticket.reasonLabel ? ` · ${i18n.__mf("tickets.welcome.reason", { reason: safeText(ticket.reasonLabel, 80) })}` : "";
  lines.push(`-# ${i18n.__mf("tickets.log.opener", { user: `<@${ticket.openerId}>` })}${reason}${link}`);
  return new ContainerBuilder().setAccentColor(accent).addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
}
