import type { ITicketReason } from "../models/TicketConfig";

/**
 * The rules of member tickets (services/tickets.ts), free of Discord and
 * Mongo so they are tested on their own: who may do what to a ticket, how
 * many a member may have open, how tickets are named and renamed, and the
 * reasons list.
 */

export const MAX_OPEN_LIMIT = 10;
export const MAX_REASONS = 25;
export const MAX_REASON_LABEL = 80;
export const MAX_REASON_DESCRIPTION = 100;
export const MAX_CLOSE_REASON = 300;
export const MAX_NAME_LENGTH = 100;
/** Discord lets a channel (or thread) be renamed twice per 10 minutes; a third waits. */
export const RENAME_WINDOW_MS = 10 * 60_000;
export const RENAMES_PER_WINDOW = 2;

export type TicketAction = "close" | "reopen" | "claim" | "add" | "remove" | "rename" | "delete";

/** Staff: Manage Server, or one of the server's ticket staff roles. */
export function isStaff(memberRoleIds: readonly string[], staffRoleIds: readonly string[], isManager: boolean): boolean {
  return isManager || staffRoleIds.some((id) => memberRoleIds.includes(id));
}

/** The opener may close their own ticket; everything else is staff work. */
export function allowed(action: TicketAction, who: { isStaff: boolean; isOpener: boolean }): boolean {
  if (who.isStaff) return true;
  return action === "close" && who.isOpener;
}

export function canOpen(openCount: number, maxOpen: number): boolean {
  return openCount < Math.max(1, maxOpen);
}

/** 42 → "0042"; bigger numbers keep all their digits. */
export function ticketNumber(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(4, "0");
}

/** One line, no markdown-breaking control characters, bounded. */
function oneLine(text: string, max: number): string {
  return text
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** "🎫 0042 · alice": thread names keep spaces, emoji and capitals. */
export function ticketThreadName(n: number, username: string): string {
  const who = oneLine(username, 60);
  return `🎫 ${ticketNumber(n)}${who ? ` · ${who}` : ""}`.slice(0, MAX_NAME_LENGTH);
}

/** Channel-name slug: lowercase letters/digits (any script), single dashes. */
export function slug(text: string, max = MAX_NAME_LENGTH): string {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
}

/** "ticket-0042-alice"; just "ticket-0042" when the name has nothing usable. */
export function ticketChannelName(n: number, username: string): string {
  const who = slug(username, 60);
  return `ticket-${ticketNumber(n)}${who ? `-${who}` : ""}`.slice(0, MAX_NAME_LENGTH);
}

/** A name typed in /ticket rename, made valid for the ticket's kind; null when nothing is left. */
export function cleanRename(name: string, mode: "thread" | "channel"): string | null {
  const cleaned = mode === "thread" ? oneLine(name, MAX_NAME_LENGTH) : slug(name);
  return cleaned ? cleaned : null;
}

/** The renames that still count against the limit (inside the window). */
export function recentRenames(history: readonly number[], now: number): number[] {
  return history.filter((at) => now - at < RENAME_WINDOW_MS);
}

/** How long a rename must wait (ms); 0 = it may go now. */
export function renameWait(history: readonly number[], now: number): number {
  const recent = recentRenames(history, now).sort((a, b) => a - b);
  if (recent.length < RENAMES_PER_WINDOW) return 0;
  return Math.max(0, recent[recent.length - RENAMES_PER_WINDOW] + RENAME_WINDOW_MS - now);
}

export type ReasonEdit =
  | { ok: true; reasons: ITicketReason[] }
  | { ok: false; error: "empty" | "limit" | "duplicate" | "notFound" };

const sameLabel = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A select value for a new reason: its slug, made unique among the others. */
export function reasonId(label: string, taken: readonly string[]): string {
  const base = slug(label, 40) || "reason";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

export function addReason(reasons: readonly ITicketReason[], label: string, description?: string | null): ReasonEdit {
  const cleanLabel = oneLine(label, MAX_REASON_LABEL);
  if (!cleanLabel) return { ok: false, error: "empty" };
  if (reasons.some((r) => sameLabel(r.label, cleanLabel))) return { ok: false, error: "duplicate" };
  if (reasons.length >= MAX_REASONS) return { ok: false, error: "limit" };
  const cleanDescription = description ? oneLine(description, MAX_REASON_DESCRIPTION) || null : null;
  const id = reasonId(cleanLabel, reasons.map((r) => r.id));
  return { ok: true, reasons: [...reasons, { id, label: cleanLabel, description: cleanDescription }] };
}

export function removeReason(reasons: readonly ITicketReason[], label: string): ReasonEdit {
  const kept = reasons.filter((r) => !sameLabel(r.label, label) && r.id !== label.trim());
  if (kept.length === reasons.length) return { ok: false, error: "notFound" };
  return { ok: true, reasons: kept };
}

/** A close reason from the modal or the command: one line, bounded; null when empty. */
export function cleanCloseReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return oneLine(reason, MAX_CLOSE_REASON) || null;
}
