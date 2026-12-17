import { ButtonBuilder, ButtonStyle, ContainerBuilder, SeparatorSpacingSize } from "discord.js";
import { safeText } from "../../../utils/format";
import { i18n } from "../../../utils/i18n";
import type { IGiveaway } from "../models/Giveaway";

/**
 * The giveaway's public card (Components V2), running and ended, in the
 * active locale (callers wrap it in the server's language).
 */

export const ACCENT = 0xeb459e;
const WON_ACCENT = 0x57f287;
const NO_WINNER_ACCENT = 0x99aab5;

export type CardGiveaway = Pick<
  IGiveaway,
  | "prize"
  | "hostId"
  | "winnerCount"
  | "endsAt"
  | "requiredRoleId"
  | "minAccountAgeDays"
  | "boosterBonus"
  | "entrantCount"
  | "status"
  | "winners"
  | "rerolled"
  | "endedAt"
> & { id: string };

const unix = (date: Date) => Math.floor(date.getTime() / 1000);
const users = (ids: readonly string[]) => ids.map((id) => `<@${id}>`).join(", ");

function requirementLines(g: CardGiveaway): string[] {
  const lines: string[] = [];
  if (g.requiredRoleId) lines.push(`- ${i18n.__mf("giveaways.card.requiredRole", { role: `<@&${g.requiredRoleId}>` })}`);
  if (g.minAccountAgeDays > 0) lines.push(`- ${i18n.__mf("giveaways.card.accountAge", { days: g.minAccountAgeDays })}`);
  if (g.boosterBonus > 0) lines.push(`- ${i18n.__mf("giveaways.card.boosterBonus", { bonus: g.boosterBonus })}`);
  return lines.length ? [`**${i18n.__("giveaways.card.requirements")}**`, ...lines] : [];
}

export function enterButtons(id: string, disabled = false): ButtonBuilder[] {
  return [
    new ButtonBuilder()
      .setCustomId(`giveaways:enter:${id}`)
      .setEmoji("🎉")
      .setLabel(i18n.__("giveaways.card.enter"))
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`giveaways:leave:${id}`)
      .setLabel(i18n.__("giveaways.card.leave"))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  ];
}

/** The running giveaway: prize, end, host, rules, entrant count, Enter / Leave. */
export function renderRunning(g: CardGiveaway): ContainerBuilder {
  const end = unix(g.endsAt);
  const head = [
    `### 🎉 ${safeText(g.prize, 200)}`,
    i18n.__mf("giveaways.card.ends", { relative: `<t:${end}:R>`, date: `<t:${end}:f>` }),
    `${i18n.__mf("giveaways.card.host", { user: `<@${g.hostId}>` })} · ${i18n.__mf("giveaways.card.winnerCount", { count: g.winnerCount })}`
  ];
  const container = new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(head.join("\n")));
  const rules = requirementLines(g);
  if (rules.length) container.addTextDisplayComponents((t) => t.setContent(rules.join("\n")));
  return container
    .addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("giveaways.card.entrants", { count: g.entrantCount })}`))
    .addActionRowComponents((row) => row.setComponents(enterButtons(g.id)));
}

/** The ended giveaway: who won (and any rerolls), or that nobody could. */
export function renderEnded(g: CardGiveaway): ContainerBuilder {
  const ended = unix(g.endedAt ?? g.endsAt);
  const result = g.winners.length
    ? `🏆 ${i18n.__mf("giveaways.card.winners", { users: users(g.winners) })}`
    : `💤 ${i18n.__("giveaways.card.noWinners")}`;
  const lines = [`### 🎉 ${safeText(g.prize, 200)}`, i18n.__mf("giveaways.card.ended", { relative: `<t:${ended}:R>` }), result];
  if (g.rerolled.length) lines.push(`🔁 ${i18n.__mf("giveaways.card.rerolled", { users: users(g.rerolled) })}`);
  return new ContainerBuilder()
    .setAccentColor(g.winners.length || g.rerolled.length ? WON_ACCENT : NO_WINNER_ACCENT)
    .addTextDisplayComponents((t) => t.setContent(lines.join("\n")))
    .addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((t) =>
      t.setContent(
        `-# ${i18n.__mf("giveaways.card.entrants", { count: g.entrantCount })} · ${i18n.__mf("giveaways.card.host", { user: `<@${g.hostId}>` })}`
      )
    );
}

export function renderCard(g: CardGiveaway): ContainerBuilder {
  return g.status === "active" ? renderRunning(g) : renderEnded(g);
}

/** A stored giveaway as the card needs it. */
export function cardOf(doc: IGiveaway): CardGiveaway {
  return { ...doc, id: String(doc._id) };
}
