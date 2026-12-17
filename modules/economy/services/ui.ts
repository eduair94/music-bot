import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  type RepliableInteraction,
  SeparatorSpacingSize
} from "discord.js";
import { currentLocale, DISCORD_LOCALES, i18n } from "../../../utils/i18n";
import { type Activity, itemDef, type Rarity } from "../data/items";

/**
 * Look and replies shared by every economy card: Components V2 containers
 * in the bot's orange, coins and items written one way everywhere.
 */

export const ACCENT = 0xf8aa2a;
export const WIN = 0x57f287;
export const LOSE = 0xed4245;
export const COIN = "🪙";
export const V2 = MessageFlags.IsComponentsV2;
export const EPHEMERAL = MessageFlags.Ephemeral;
export const NO_MENTIONS = { parse: [] as never[] };

export const RARITY_EMOJI: Record<Rarity, string> = {
  common: "⚪",
  uncommon: "🟢",
  rare: "🔵",
  epic: "🟣",
  legendary: "🟠",
  mythic: "🔴"
};

export const ACTIVITY_EMOJI: Record<Activity, string> = { fish: "🎣", hunt: "🏹", mine: "⛏️" };

function numberLocale(): string {
  return DISCORD_LOCALES[currentLocale()]?.[0] ?? "en-US";
}

export function num(n: number): string {
  return new Intl.NumberFormat(numberLocale(), { maximumFractionDigits: 0 }).format(Math.floor(n));
}

/** "🪙 **1,250**" */
export function coins(n: number): string {
  return `${COIN} **${num(n)}**`;
}

export function itemName(id: string): string {
  return i18n.__(`economy.item.${id}`);
}

/** "🐟 Tuna", or "🐟 Tuna ×3". */
export function itemLabel(id: string, quantity?: number): string {
  const emoji = itemDef(id)?.emoji ?? "📦";
  return `${emoji} ${itemName(id)}${quantity && quantity !== 1 ? ` ×${num(quantity)}` : ""}`;
}

export function rarityLabel(rarity: Rarity): string {
  return `${RARITY_EMOJI[rarity]} ${i18n.__(`economy.rarity.${rarity}`)}`;
}

/** `▰▰▰▱▱▱▱▱▱▱` */
export function bar(into: number, span: number, width = 10): string {
  const filled = span > 0 ? Math.max(0, Math.min(width, Math.round((into / span) * width))) : width;
  return "▰".repeat(filled) + "▱".repeat(width - filled);
}

/** Discord relative time, e.g. "in 3 minutes". */
export function relTime(ms: number): string {
  return `<t:${Math.ceil(ms / 1000)}:R>`;
}

/** A card: a title line, then blocks of text with thin separators. */
export function card(accent: number, title: string, ...blocks: Array<string | null | undefined | false>): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(accent).addTextDisplayComponents((t) => t.setContent(`### ${title}`));
  for (const block of blocks) {
    if (!block) continue;
    container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents((t) => t.setContent(block));
  }
  return container;
}

export function button(customId: string, label: string, style = ButtonStyle.Secondary, emoji?: string, disabled = false): ButtonBuilder {
  const b = new ButtonBuilder().setCustomId(customId).setLabel(label.slice(0, 80)).setStyle(style).setDisabled(disabled);
  return emoji ? b.setEmoji(emoji) : b;
}

export function withButtons(container: ContainerBuilder, buttons: ButtonBuilder[]): ContainerBuilder {
  for (let i = 0; i < buttons.length; i += 5) {
    const row = buttons.slice(i, i + 5);
    if (row.length) container.addActionRowComponents((r) => r.setComponents(row));
  }
  return container;
}

export interface RespondOptions {
  /** Only the person sees it. */
  ephemeral?: boolean;
  /** Replace the card the button was on instead of answering below it. */
  update?: boolean;
  /** Short notes under the card (a season that just closed, a level up…). */
  notes?: string[];
}

/** Send a card as the answer to a command or a button. */
export async function respond(interaction: RepliableInteraction, container: ContainerBuilder, options: RespondOptions = {}): Promise<unknown> {
  const notes = (options.notes ?? []).filter(Boolean);
  if (notes.length) container.addTextDisplayComponents((t) => t.setContent(notes.map((n) => `-# ${n}`).join("\n")));
  const flags = options.ephemeral ? V2 | EPHEMERAL : V2;
  if (options.update && interaction.isMessageComponent()) {
    return interaction.update({ components: [container], flags: V2, allowedMentions: NO_MENTIONS });
  }
  if (interaction.deferred || interaction.replied) {
    if (interaction.deferred && !interaction.replied) return interaction.editReply({ components: [container], flags: V2, allowedMentions: NO_MENTIONS });
    return interaction.followUp({ components: [container], flags, allowedMentions: NO_MENTIONS });
  }
  return interaction.reply({ components: [container], flags, allowedMentions: NO_MENTIONS });
}

/** A private one-line answer (refusals, errors). */
export async function tell(interaction: RepliableInteraction, text: string): Promise<unknown> {
  const payload = { content: text, flags: EPHEMERAL, allowedMentions: NO_MENTIONS } as const;
  if (interaction.deferred && !interaction.replied) return interaction.editReply({ content: text, allowedMentions: NO_MENTIONS });
  if (interaction.replied) return interaction.followUp(payload);
  return interaction.reply(payload);
}
