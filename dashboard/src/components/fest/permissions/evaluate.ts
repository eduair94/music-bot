/**
 * Client-side mirror of the bot's permission gate, used by "Check a member"
 * so anyone can see why an action is allowed or blocked. Order of rules:
 *   1. admins always pass
 *   2. deny lists (member, then role) beat everything below
 *   3. allow lists (member, then role)
 *   4. the wristband: everyone → yes; DJs → a DJ role; admins → no
 * Notes list the house rules that can still let a blocked member act.
 * A verdict carries message keys (`permissions.rules.*`,
 * `permissions.notes.*`), never prose.
 */
import type { Group, PermissionConfig } from "@/lib/dash/types";

export interface Subject {
  /** Role ids the member holds (without @everyone). */
  roles: string[];
  userId?: string;
  /** Manage Server or the admin role. */
  isAdmin?: boolean;
}

export type RuleSource = "admin" | "deny-user" | "deny-role" | "allow-user" | "allow-role" | "everyone" | "dj-role" | "dj-only" | "admins-only";

/** The rule that decided, as a `permissions.rules.*` key. */
export type RuleKey =
  | "admin"
  | "denyUser"
  | "denyRole"
  | "allowUser"
  | "allowRole"
  | "everyone"
  | "djRole"
  | "djOnlyNoRole"
  | "djOnlyNotDj"
  | "djOnlyUnset"
  | "adminsOnly";

/** A house rule that still lets a blocked member act, as a `permissions.notes.*` key. */
export type Note = "alone" | "ownSong" | "voteSkip";

export interface Verdict {
  ok: boolean;
  source: RuleSource;
  /** The rule that decided it. */
  rule: RuleKey;
  /** Role ids the rule names: the matched role, or the member's roles for "isn't a DJ role". */
  roles: string[];
  /** House rules that still let a blocked member act ("unless …"). */
  notes: Note[];
}

/** The "alone with the bot" house rule, as it appears in `notes`. */
export const NOTE_ALONE: Note = "alone";

export function evaluate(config: PermissionConfig, group: Group, subject: Subject): Verdict {
  const rule = config.groups[group];
  const pass = (source: RuleSource, key: RuleKey, roles: string[] = []): Verdict => ({ ok: true, source, rule: key, roles, notes: [] });
  const block = (source: RuleSource, key: RuleKey, roles: string[] = [], notes: Note[] = []): Verdict => ({
    ok: false,
    source,
    rule: key,
    roles,
    notes,
  });

  if (subject.isAdmin) return pass("admin", "admin");

  if (subject.userId && rule.denyUsers.includes(subject.userId)) return block("deny-user", "denyUser");
  const deniedRole = subject.roles.find((r) => rule.denyRoles.includes(r));
  if (deniedRole) return block("deny-role", "denyRole", [deniedRole]);

  if (subject.userId && rule.allowUsers.includes(subject.userId)) return pass("allow-user", "allowUser");
  const allowedRole = subject.roles.find((r) => rule.allowRoles.includes(r));
  if (allowedRole) return pass("allow-role", "allowRole", [allowedRole]);

  if (rule.mode === "everyone") return pass("everyone", "everyone");

  const notes: Note[] = [];
  const o = config.options;
  if (o.requesterCanSkipOwn && group === "skip") notes.push("ownSong");
  if (o.requesterCanSkipOwn && group === "queue") notes.push("ownSong");
  if (o.voteSkip.enabled && group === "skip") notes.push("voteSkip");

  if (rule.mode === "dj") {
    const djRole = subject.roles.find((r) => config.djRoles.includes(r));
    if (djRole) return pass("dj-role", "djRole", [djRole]);
    if (o.aloneIsDj) notes.unshift(NOTE_ALONE);
    if (!config.djRoles.length) return block("dj-only", "djOnlyUnset", [], notes);
    return subject.roles.length === 0 ? block("dj-only", "djOnlyNoRole", [], notes) : block("dj-only", "djOnlyNotDj", subject.roles, notes);
  }

  return block("admins-only", "adminsOnly", [], notes);
}
