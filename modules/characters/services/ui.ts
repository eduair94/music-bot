import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  type InteractionReplyOptions,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SeparatorSpacingSize,
  TextInputBuilder,
  TextInputStyle
} from "discord.js";
import { type AiAccess } from "../../../services/ai/aiAccess";
import type { ClaudeFailure } from "../../../services/ai/claudeCredits";
import { mention } from "../../../structs/commandRegistry";
import { safeText } from "../../../utils/format";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { premiumUpsell } from "../../../utils/upsell";
import { type CharacterLimits, type CharacterProfile, clip, colorHex, MESSAGE_MAX } from "./logic";
import type { SongIdea } from "./prompts";
import type { QuotaRefusal, UseKind } from "./quota";

/** Cards, buttons, modals and refusal lines of the characters module. Copy: locales/en.json `characters.*`. */

export const ACCENT = 0x8b5cf6;
export const V2 = MessageFlags.IsComponentsV2;
export const EPHEMERAL = MessageFlags.Ephemeral;
/** Custom id namespace (components/handlers.ts). */
export const NS = "characters";

/** Builder text in English plus its translations, like the core commands. */
export function described<T extends { setDescription(text: string): T; setDescriptionLocalizations(map: Record<string, string> | null): T }>(
  builder: T,
  key: string
): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}

export function characterLine(c: CharacterProfile): string {
  return `${c.emoji} **${safeText(c.name, 32)}** · ${safeText(c.description, 100)}`;
}

export function replyButton(key: string): ButtonBuilder {
  return new ButtonBuilder().setCustomId(`${NS}:reply:${key}`).setLabel(i18n.__("characters.talk.replyButton")).setEmoji("💬").setStyle(ButtonStyle.Secondary);
}

export function replyRow(key: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(replyButton(key));
}

/** The "say something" modal behind the Reply and Talk buttons. */
export function talkModal(character: CharacterProfile): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId("message")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(MESSAGE_MAX)
    .setPlaceholder(clip(i18n.__mf("characters.talk.modalPlaceholder", { name: character.name }), 100));
  return new ModalBuilder()
    .setCustomId(`${NS}:say:${character.key}`)
    .setTitle(clip(i18n.__mf("characters.talk.modalTitle", { name: character.name }), 45))
    .addLabelComponents(new LabelBuilder().setLabel(i18n.__("characters.talk.modalLabel")).setTextInputComponent(input));
}

/** "> what you said" over the character's answer: the /talk reply when the answer is posted by webhook. */
export function quoteLine(message: string, character: CharacterProfile): string {
  const quoted = clip(message, 900)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `${quoted}\n-# 💬 ${i18n.__mf("characters.talk.to", { name: safeText(character.name, 32) })}`;
}

/** The answer as a card, when the bot can't post as the character (no Manage Webhooks). */
export function answerCard(character: CharacterProfile, message: string, reply: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(character.color)
    .addTextDisplayComponents((t) => t.setContent(quoteLine(message, character)))
    .addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((t) => t.setContent(`### ${character.emoji} ${safeText(character.name, 32)}\n${reply}`))
    .addActionRowComponents((row) => row.setComponents(replyButton(character.key)));
}

export function listCard(builtins: CharacterProfile[], customs: CharacterProfile[], limit: number): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(ACCENT);
  container.addTextDisplayComponents((t) =>
    t.setContent([`### 🎭 ${i18n.__("characters.list.title")}`, i18n.__mf("characters.list.intro", { talk: mention("talk") })].join("\n"))
  );
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  container.addTextDisplayComponents((t) => t.setContent([`**${i18n.__("characters.list.builtin")}**`, ...builtins.map(characterLine)].join("\n")));
  const own = customs.length
    ? customs.map(characterLine)
    : [i18n.__mf("characters.list.noneYet", { create: mention("character", "create") })];
  const heading = `**${i18n.__mf("characters.list.server", { count: customs.length, limit })}**`;
  container.addTextDisplayComponents((t) => t.setContent([heading, ...own].join("\n").slice(0, 3000)));
  container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("characters.list.footer", { forget: mention("character", "forget") })}`));
  return container;
}

export function infoCard(character: CharacterProfile): ContainerBuilder {
  const lines = [`### ${character.emoji} ${safeText(character.name, 32)}`, safeText(character.description, 100)];
  const container = new ContainerBuilder().setAccentColor(character.color).addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  if (!character.builtin) {
    container.addTextDisplayComponents((t) =>
      t.setContent(`**${i18n.__("characters.info.personality")}**\n${safeText(character.persona, 1000)}`)
    );
  }
  const origin = character.builtin
    ? i18n.__("characters.info.builtin")
    : i18n.__mf("characters.info.custom", { user: `<@${character.createdBy}>` });
  container.addTextDisplayComponents((t) => t.setContent(`-# ${origin}`));
  container.addActionRowComponents((row) =>
    row.setComponents(
      new ButtonBuilder()
        .setCustomId(`${NS}:reply:${character.key}`)
        .setLabel(i18n.__mf("characters.info.talk", { name: clip(character.name, 32) }))
        .setEmoji("💬")
        .setStyle(ButtonStyle.Primary)
    )
  );
  return container;
}

/** The character form: create (empty) or edit (filled in). Five text inputs, Discord's maximum. */
export function characterModal(customId: string, title: string, current?: CharacterProfile): ModalBuilder {
  const field = (id: string, style: TextInputStyle, min: number, max: number, required: boolean, value?: string) => {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setPlaceholder(clip(i18n.__(`characters.form.${id}.placeholder`), 100))
      .setStyle(style)
      .setRequired(required)
      .setMaxLength(max);
    if (required) input.setMinLength(min);
    if (value) input.setValue(value);
    return new LabelBuilder()
      .setLabel(i18n.__(`characters.form.${id}.label`))
      .setDescription(i18n.__(`characters.form.${id}.description`))
      .setTextInputComponent(input);
  };
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(clip(title, 45))
    .addLabelComponents(
      field("name", TextInputStyle.Short, 2, 32, true, current?.name),
      field("description", TextInputStyle.Short, 3, 100, true, current?.description),
      field("persona", TextInputStyle.Paragraph, 20, 1000, true, current?.persona),
      field("emoji", TextInputStyle.Short, 0, 24, false, current?.emoji),
      field("color", TextInputStyle.Short, 0, 7, false, current ? colorHex(current.color) : undefined)
    );
}

export function songCard(song: SongIdea): ContainerBuilder {
  const facts = [song.genre, song.key, song.tempo ? `${song.tempo} BPM` : ""].filter(Boolean).map((f) => safeText(f, 60));
  const container = new ContainerBuilder().setAccentColor(ACCENT);
  container.addTextDisplayComponents((t) =>
    t.setContent([`### 📝 ${safeText(song.title, 80)}`, `-# ${i18n.__("characters.song.label")}`, facts.join(" · ")].filter(Boolean).join("\n"))
  );
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  const body = song.sections.map((s) => `**${safeText(s.name, 40)}**${s.chords ? ` · \`${s.chords.replace(/`/g, "'")}\`` : ""}\n${safeText(s.lyrics, 400)}`);
  container.addTextDisplayComponents((t) => t.setContent(body.join("\n\n")));
  if (song.tip) container.addTextDisplayComponents((t) => t.setContent(`-# 💡 ${safeText(song.tip, 200)}`));
  return container;
}

export function imageCard(prompt: string, file: string, styleLabel: string | null): ContainerBuilder {
  const caption = [safeText(clip(prompt, 200), 200), styleLabel].filter(Boolean).join(" · ");
  return new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addMediaGalleryComponents((gallery) => gallery.addItems((item) => item.setURL(`attachment://${file}`).setDescription(clip(prompt, 1000))))
    .addTextDisplayComponents((t) => t.setContent(`-# 🎨 ${caption} · ${i18n.__("characters.imagine.madeWithAi")}`));
}

/** Why a request did not run: daily quotas (with the Founder offer on free servers), bursts, one at a time. */
export function refusalReply(kind: UseKind, reason: QuotaRefusal, access?: AiAccess, limits?: CharacterLimits): InteractionReplyOptions {
  const what = i18n.__(`characters.quota.what.${kind}`);
  switch (reason) {
    case "busy":
      return { content: `⏳ ${i18n.__("characters.quota.busy")}`, flags: EPHEMERAL };
    case "slowdown":
      return { content: `⏳ ${i18n.__("characters.quota.slowdown")}`, flags: EPHEMERAL };
    case "fleet":
      return { content: `⏳ ${i18n.__("characters.quota.fleet")}`, flags: EPHEMERAL };
    case "member": {
      const limit = kind === "chat" ? limits?.chatMember : limits?.imageMember;
      return { content: `⏳ ${i18n.__mf("characters.quota.member", { limit: limit ?? 0, what })}`, flags: EPHEMERAL };
    }
    case "server": {
      const limit = kind === "chat" ? limits?.chatServer : limits?.imageServer;
      const content = `⏳ ${i18n.__mf("characters.quota.server", { limit: limit ?? 0, what })}`;
      if (access && !access.premium) return { ...premiumUpsell("ai_dj"), content } as InteractionReplyOptions;
      return { content, flags: EPHEMERAL };
    }
  }
}

export function failureLine(reason: ClaudeFailure | "image"): string {
  switch (reason) {
    case "unconfigured":
      return `🤖 ${i18n.__("characters.failure.unconfigured")}`;
    case "unavailable":
      return `🤖 ${i18n.__("characters.failure.busy")}`;
    case "refused":
      return `🤖 ${i18n.__("characters.failure.refused")}`;
    case "image":
      return `🎨 ${i18n.__("characters.failure.image")}`;
    default:
      return `🤖 ${i18n.__("characters.failure.failed")}`;
  }
}
