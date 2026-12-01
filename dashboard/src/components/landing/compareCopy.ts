/**
 * Translated text of src/data/comparison.ts (landing.compareData). The data file
 * keeps the English text for the site assistant and the tests; pages render
 * this copy, looked up by the data's stable ids.
 */
import {
  checkedOn,
  COMPARE_VALUES,
  type Bot,
  type Cell,
  type Column,
  type Note,
  type RetiredBot,
  type Source,
} from "@/data/comparison";
import type { useTranslations } from "next-intl";

export type CompareT = ReturnType<typeof useTranslations<"landing.compareData">>;
type Key = Parameters<CompareT>[0];

const text = (t: CompareT, key: string) => t(key as Key, COMPARE_VALUES);

export const columnLabel = (t: CompareT, column: Column) => text(t, `columns.${column.key}.label`);

export const columnHint = (t: CompareT, column: Column) => (column.hint ? text(t, `columns.${column.key}.hint`) : null);

/** null when the bot's own pages don't say (rendered as "Not stated"). */
export const cellValue = (t: CompareT, bot: Bot, column: Column, cell: Cell = bot.cells[column.key]) =>
  cell.value === null ? null : text(t, `bots.${bot.id}.cells.${column.key}`);

export const botFit = (t: CompareT, bot: Bot) => text(t, `bots.${bot.id}.fit`);

export const noteText = (t: CompareT, owner: Bot | RetiredBot, note: Note) =>
  text(t, "isBypass" in owner ? `bots.${owner.id}.notes.${note.id}` : `retired.${owner.id}.notes.${note.id}`);

export const retiredStatus = (t: CompareT, bot: RetiredBot) => text(t, `retired.${bot.id}.status`);

export const sourceLabel = (t: CompareT, source: Source) => (source.id ? text(t, `sources.${source.id}`) : source.label);

/**
 * The check date: "28 Nov 2026" / "28 November 2026" in English (day first, as
 * checkedOnShort/checkedOnLong), the reader's own date order elsewhere.
 */
export function checkedDate(locale: string, month: "short" | "long"): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
    day: "numeric",
    month,
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${checkedOn}T00:00:00Z`));
}
