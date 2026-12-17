import { formatDuration, MAX_TEMP_BAN_MS, MAX_TIMEOUT_MS, MIN_DURATION_MS, parseDuration } from "./durationLogic";

/**
 * Warning escalation: when a member's count of (not voided) warnings reaches
 * a rule's number, Bypass applies the rule's action by itself. Servers write
 * their rules as text in /mod config, e.g. "3 timeout 1h, 5 kick, 7 ban 7d".
 */

export const ESCALATION_ACTIONS = ["timeout", "kick", "ban"] as const;
export type EscalationAction = (typeof ESCALATION_ACTIONS)[number];

export interface EscalationRule {
  /** Fires when the member reaches exactly this many warnings. */
  warnings: number;
  action: EscalationAction;
  /** Timeout length (required), or a temporary ban's length (optional: permanent without). */
  durationMs?: number | null;
}

/** 3 warnings → 1 hour timeout, 5 → kick. Strict enough to matter, mild enough not to surprise. */
export const DEFAULT_ESCALATION: readonly EscalationRule[] = Object.freeze([
  { warnings: 3, action: "timeout", durationMs: 60 * 60 * 1000 },
  { warnings: 5, action: "kick" }
]);

export const MAX_RULES = 10;
export const MAX_WARNINGS = 50;

/**
 * The rule that fires at this warning count, or null. Exact match on
 * purpose: the 4th warning after a 3-warning timeout does not time the
 * member out again; the next rule up does its own thing.
 */
export function escalationFor(rules: readonly EscalationRule[], warningCount: number): EscalationRule | null {
  return rules.find((rule) => rule.warnings === warningCount) ?? null;
}

export type EscalationParseError =
  /** An entry isn't "<count> <action> [duration]". */
  | "syntax"
  /** Count outside 1…MAX_WARNINGS. */
  | "count"
  /** Not timeout, kick or ban. */
  | "action"
  /** Missing or out-of-range duration. */
  | "duration"
  /** Two rules for the same count. */
  | "duplicate"
  /** More than MAX_RULES. */
  | "tooMany";

export type EscalationParse =
  | { ok: true; rules: EscalationRule[] }
  | { ok: false; error: EscalationParseError; entry: string };

/**
 * "3 timeout 1h, 5 kick, 7 ban 7d" → rules sorted by count. Entries are
 * separated by commas or semicolons; "3=timeout:1h" works too. An empty
 * text gives no rules (the caller decides what "off" means).
 */
export function parseEscalation(text: string): EscalationParse {
  const entries = text
    .split(/[,;\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length > MAX_RULES) return { ok: false, error: "tooMany", entry: entries[MAX_RULES] };

  const rules: EscalationRule[] = [];
  for (const entry of entries) {
    const match = /^(\d+)\s*(?:warnings?|warns?)?\s*[=:>\-\s]*\s*([a-z]+)\s*[:\s]?\s*(.*)$/i.exec(entry);
    if (!match) return { ok: false, error: "syntax", entry };
    const warnings = Number(match[1]);
    const action = match[2].toLowerCase() === "mute" ? "timeout" : match[2].toLowerCase();
    const durationText = match[3].trim();
    if (!Number.isInteger(warnings) || warnings < 1 || warnings > MAX_WARNINGS) return { ok: false, error: "count", entry };
    if (!(ESCALATION_ACTIONS as readonly string[]).includes(action)) return { ok: false, error: "action", entry };

    let durationMs: number | null = null;
    if (durationText) {
      durationMs = parseDuration(durationText);
      const max = action === "timeout" ? MAX_TIMEOUT_MS : MAX_TEMP_BAN_MS;
      if (action === "kick" || durationMs === null || durationMs < MIN_DURATION_MS || durationMs > max) {
        return { ok: false, error: "duration", entry };
      }
    } else if (action === "timeout") {
      return { ok: false, error: "duration", entry };
    }

    if (rules.some((rule) => rule.warnings === warnings)) return { ok: false, error: "duplicate", entry };
    rules.push(durationMs ? { warnings, action: action as EscalationAction, durationMs } : { warnings, action: action as EscalationAction });
  }
  rules.sort((a, b) => a.warnings - b.warnings);
  return { ok: true, rules };
}

/** Rules back to the text people type: "3 timeout 1h, 5 kick". */
export function formatEscalation(rules: readonly EscalationRule[]): string {
  return rules
    .map((rule) => [String(rule.warnings), rule.action, rule.durationMs ? formatDuration(rule.durationMs).replace(/ /g, "") : ""].filter(Boolean).join(" "))
    .join(", ");
}
