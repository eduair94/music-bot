/**
 * Moderation cases: every action gets a number per server (#1, #2…), kept
 * forever so `/mod cases` shows a member's whole history. The rules here are
 * free of Discord and Mongo; services/cases.ts stores them.
 */

export const CASE_ACTIONS = ["ban", "unban", "kick", "timeout", "untimeout", "warn", "note", "lockdown", "unlock"] as const;
export type CaseAction = (typeof CASE_ACTIONS)[number];

/** Actions taken on one member (the rest, lockdown and unlock, act on the whole server). */
export type MemberAction = Exclude<CaseAction, "lockdown" | "unlock">;

/** Discord keeps audit-log reasons to 512 characters; ours leave room for the moderator's name. */
export const REASON_MAX = 450;
/** Cases per page in /mod cases. */
export const CASES_PER_PAGE = 8;

export const ACTION_EMOJI: Readonly<Record<CaseAction, string>> = {
  ban: "🔨",
  unban: "🕊️",
  kick: "👢",
  timeout: "🔇",
  untimeout: "🔊",
  warn: "⚠️",
  note: "📝",
  lockdown: "🔒",
  unlock: "🔓"
};

/** Card accents: red for removals, amber for warnings, green for lifting, grey for notes. */
export const ACTION_ACCENT: Readonly<Record<CaseAction, number>> = {
  ban: 0xed4245,
  unban: 0x57f287,
  kick: 0xf0663a,
  timeout: 0xfee75c,
  untimeout: 0x57f287,
  warn: 0xf8aa2a,
  note: 0x99aab5,
  lockdown: 0xed4245,
  unlock: 0x57f287
};

export function isCaseAction(value: unknown): value is CaseAction {
  return typeof value === "string" && (CASE_ACTIONS as readonly string[]).includes(value);
}

/**
 * The atomic per-server counter: one document per server whose `seq` is
 * incremented and read back in the same operation, so two moderators acting
 * at the same moment never get the same case number. Upsert starts a new
 * server at #1.
 */
export function counterUpdate(guildId: string): {
  filter: { _id: string };
  update: { $inc: { seq: 1 } };
  options: { upsert: true; returnDocument: "after" };
} {
  return { filter: { _id: guildId }, update: { $inc: { seq: 1 } }, options: { upsert: true, returnDocument: "after" } };
}

/** "#12", "12", " 12 " → 12; null for anything that isn't a positive whole number. */
export function parseCaseNumber(input: string | number | null | undefined): number | null {
  const text = String(input ?? "").trim().replace(/^#/, "");
  if (!/^\d{1,9}$/.test(text)) return null;
  const n = Number(text);
  return n > 0 ? n : null;
}

/** A warning counts toward escalation until a moderator voids its case. */
export function countsAsWarning(entry: { action: CaseAction; voided?: boolean | null }): boolean {
  return entry.action === "warn" && !entry.voided;
}

/**
 * The reason Discord shows in the audit log. The bot performs the action, so
 * the audit log would otherwise name the bot and not who asked for it.
 */
export function auditReason(moderatorName: string, reason: string | null): string {
  const full = reason ? `${moderatorName}: ${reason}` : moderatorName;
  return full.length > 512 ? `${full.slice(0, 511)}…` : full;
}

/** A page index inside 0…last for `total` cases. */
export function clampPage(page: number, total: number, perPage: number = CASES_PER_PAGE): number {
  const last = Math.max(0, Math.ceil(total / perPage) - 1);
  if (!Number.isFinite(page)) return 0;
  return Math.min(last, Math.max(0, Math.floor(page)));
}

/** Whether a temporary ban is due for its unban. */
export function tempBanDue(entry: { pending?: boolean | null; expiresAt?: Date | null }, now: number): boolean {
  return Boolean(entry.pending && entry.expiresAt && entry.expiresAt.getTime() <= now);
}
