/** /changelog: releases and small improvements on one timeline. Pure. */

import type { ChangelogEntry } from "../../../shared/changelog";
import type { Update } from "../data/updates";

export interface ChangelogDay {
  date: string;
  /** Newest version first. */
  releases: ChangelogEntry[];
  updates: Update[];
}

/** Every day something shipped, newest first. Releases come oldest first, as shared/changelog.ts keeps them. */
export function changelogDays(releases: readonly ChangelogEntry[], updates: readonly Update[]): ChangelogDay[] {
  const days = new Map<string, ChangelogDay>();
  const day = (date: string) => {
    let found = days.get(date);
    if (!found) days.set(date, (found = { date, releases: [], updates: [] }));
    return found;
  };
  for (const release of releases) day(release.date).releases.unshift(release);
  for (const update of updates) day(update.date).updates.push(update);
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export interface InlinePart {
  text: string;
  bold: boolean;
  code: boolean;
}

/** The two marks the lines use, **bold** and `code` (also code inside bold); anything else stays as written. */
export function inlineParts(line: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const push = (text: string, bold: boolean) => {
    text.split(/`([^`]+)`/).forEach((piece, i) => {
      if (piece) parts.push({ text: piece, bold, code: i % 2 === 1 });
    });
  };
  line.split(/\*\*(.+?)\*\*/).forEach((piece, i) => push(piece, i % 2 === 1));
  return parts;
}
