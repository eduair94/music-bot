import { type ChatInputCommandInteraction, MessageFlags } from "discord.js";
import { noteRefusal } from "../../../services/telemetry/events";
import { descriptionLocalizations, i18n } from "../../../utils/i18n";
import { REASON_MAX } from "./caseLogic";
import { durationProblem, formatDuration, parseDuration } from "./durationLogic";

/**
 * Small helpers the module's command files share: localized builder text and
 * the duration option, read the same way everywhere.
 */

/** Description plus its translations, read from the locale files at load (like /settings). */
export function described<T extends { setDescription(text: string): T; setDescriptionLocalizations(map: Record<string, string> | null): T }>(
  builder: T,
  key: string
): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}

/** Choice copy with its translations. */
export function choice<V extends string | number>(key: string, value: V): { name: string; name_localizations?: Record<string, string>; value: V } {
  return { name: i18n.__(key), name_localizations: descriptionLocalizations(key), value };
}

/** The reason option, trimmed; null when empty. */
export function readReason(interaction: ChatInputCommandInteraction, name = "reason"): string | null {
  const text = interaction.options.getString(name)?.trim();
  return text ? text.slice(0, REASON_MAX) : null;
}

/**
 * A duration option as milliseconds. Replies with what went wrong and returns
 * undefined when the text is not usable; null when the option was left empty.
 */
export async function readDuration(
  interaction: ChatInputCommandInteraction,
  name: string,
  max: number,
  fallback: number | null = null
): Promise<number | null | undefined> {
  const input = interaction.options.getString(name)?.trim();
  if (!input) return fallback;
  const ms = parseDuration(input);
  const problem = durationProblem(ms, max);
  if (!problem) return ms;
  const text =
    problem === "invalid"
      ? i18n.__mf("moderation.refuse.durationInvalid", { input: input.slice(0, 40) })
      : problem === "tooShort"
        ? i18n.__("moderation.refuse.durationTooShort")
        : i18n.__mf("moderation.refuse.durationTooLong", { max: formatDuration(max) });
  noteRefusal(interaction, `moderation:duration:${problem}`);
  await interaction.reply({ content: `⏱️ ${text}`, flags: MessageFlags.Ephemeral });
  return undefined;
}
