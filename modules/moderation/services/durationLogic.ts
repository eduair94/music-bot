/**
 * Durations moderators type ("10m", "2h", "1d 12h", "90 minutes") and the
 * limits Discord puts on them. Pure, so the parsing is tested on its own.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Discord refuses a timeout longer than 28 days. */
export const MAX_TIMEOUT_MS = 28 * DAY;
/** Discord pauses invites and DMs for at most 24 hours at a time. */
export const MAX_LOCKDOWN_MS = DAY;
/** A temporary ban longer than a year is a permanent one in all but name. */
export const MAX_TEMP_BAN_MS = 365 * DAY;
/** Shorter than this is a typo, not a punishment. */
export const MIN_DURATION_MS = 10 * SECOND;

const UNITS: Record<string, number> = {
  s: SECOND,
  sec: SECOND,
  secs: SECOND,
  second: SECOND,
  seconds: SECOND,
  m: MINUTE,
  min: MINUTE,
  mins: MINUTE,
  minute: MINUTE,
  minutes: MINUTE,
  h: HOUR,
  hr: HOUR,
  hrs: HOUR,
  hour: HOUR,
  hours: HOUR,
  d: DAY,
  day: DAY,
  days: DAY,
  w: WEEK,
  week: WEEK,
  weeks: WEEK
};

/**
 * "10m", "2h", "1d", "1h30m", "1d 12h", "90 minutes" → milliseconds. A bare
 * number means minutes (what people mean by "/timeout 10"). Null when the
 * text is not a duration, so the caller can say what it accepts.
 */
export function parseDuration(input: string | null | undefined): number | null {
  const text = (input ?? "").trim().toLowerCase().replace(/,/g, " ");
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * MINUTE);

  const part = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let total = 0;
  let consumed = "";
  for (let match = part.exec(text); match; match = part.exec(text)) {
    const unit = UNITS[match[2]];
    if (!unit) return null;
    total += Number(match[1]) * unit;
    consumed += match[0];
  }
  // Every non-space character must belong to a number+unit pair ("2h foo" is not a duration).
  if (consumed.replace(/\s/g, "") !== text.replace(/\s/g, "")) return null;
  return total > 0 ? Math.round(total) : null;
}

export type DurationProblem = "invalid" | "tooShort" | "tooLong";

/** Why a parsed duration can't be used, or null when it can. */
export function durationProblem(ms: number | null, max: number, min: number = MIN_DURATION_MS): DurationProblem | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return "invalid";
  if (ms < min) return "tooShort";
  if (ms > max) return "tooLong";
  return null;
}

/** 5_400_000 → "1h 30m"; at most the two largest units, so "27d 23h" not "27d 23h 59m 59s". */
export function formatDuration(ms: number): string {
  const parts: string[] = [];
  let rest = Math.max(0, Math.round(ms / SECOND)) * SECOND;
  for (const [unit, size] of [["d", DAY], ["h", HOUR], ["m", MINUTE], ["s", SECOND]] as const) {
    const amount = Math.floor(rest / size);
    if (amount > 0) parts.push(`${amount}${unit}`);
    rest -= amount * size;
    if (parts.length === 2) break;
  }
  return parts.join(" ") || "0s";
}
