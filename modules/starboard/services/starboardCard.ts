import { ContainerBuilder, SeparatorSpacingSize } from "discord.js";
import { i18n } from "../../../utils/i18n";
import type { IStarboardConfig } from "../models/StarboardConfig";
import { displayEmoji } from "./starboardLogic";

/** The starboard's settings card (/starboard settings and after setup), in the active locale. */

export const ACCENT = 0xf1c40f;

export type CardConfig = Pick<
  IStarboardConfig,
  "enabled" | "channelId" | "emoji" | "threshold" | "selfStar" | "allowNsfw" | "removeBelow" | "ignoredChannelIds"
>;

/** `notes`: lines shown under the title (what setup just did, a warning). */
export function renderSettings(config: CardConfig, notes: readonly string[] = []): ContainerBuilder {
  const on = config.enabled && Boolean(config.channelId);
  const status = i18n.__(on ? "starboard.card.on" : "starboard.card.off");
  const board = config.channelId
    ? i18n.__mf("starboard.card.channel", { channel: `<#${config.channelId}>` })
    : i18n.__("starboard.card.noChannel");
  const ignored = config.ignoredChannelIds.length
    ? i18n.__mf("starboard.card.ignored", { channels: config.ignoredChannelIds.map((id) => `<#${id}>`).join(", ") })
    : i18n.__("starboard.card.ignoredNone");
  const rules = [
    `- ${i18n.__mf("starboard.card.threshold", { threshold: config.threshold, emoji: displayEmoji(config.emoji) })}`,
    `- ${i18n.__(config.selfStar ? "starboard.card.selfStarOn" : "starboard.card.selfStarOff")}`,
    `- ${i18n.__(config.allowNsfw ? "starboard.card.nsfwOn" : "starboard.card.nsfwOff")}`,
    `- ${i18n.__(config.removeBelow ? "starboard.card.removeBelowOn" : "starboard.card.removeBelowOff")}`
  ];
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((t) => t.setContent([`### ${displayEmoji(config.emoji)} ${i18n.__("starboard.card.title")} · ${status}`, board].join("\n")));
  if (notes.length) container.addTextDisplayComponents((t) => t.setContent(notes.join("\n")));
  return container
    .addTextDisplayComponents((t) => t.setContent([...rules, ignored].join("\n")))
    .addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__("starboard.card.footer")}`));
}
