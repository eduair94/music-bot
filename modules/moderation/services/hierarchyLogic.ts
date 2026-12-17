/**
 * Who may act on whom. Discord itself only checks the bot's rank, so without
 * these rules any moderator could use Bypass to ban someone ranked above them.
 * Pure: the command passes role positions in, the copy for each refusal lives
 * in locales/en.json under moderation.refuse.*.
 */

export type HierarchyRefusal =
  /** The moderator picked themselves. */
  | "self"
  /** The server owner can't be moderated by anyone. */
  | "owner"
  /** The bot itself. */
  | "bot"
  /** The target's top role is at or above the moderator's. */
  | "moderatorRank"
  /** The target's top role is at or above the bot's: Discord would refuse. */
  | "botRank"
  /** Discord never times out an administrator. */
  | "administrator";

export interface HierarchyInput {
  actorId: string;
  targetId: string;
  ownerId: string;
  botId: string;
  /** Position of the moderator's highest role. */
  actorTop: number;
  /** Position of the bot's highest role. */
  botTop: number;
  /** Position of the target's highest role; null when they are not in the server (a ban by id). */
  targetTop: number | null;
  /** The target holds Administrator (only matters for timeouts). */
  targetIsAdmin?: boolean;
  /** Check the bot's rank too: false for warnings and notes, which Discord never sees. */
  botActs: boolean;
  /** A timeout: administrators are immune. */
  isTimeout?: boolean;
}

/** The reason the action must not happen, or null when it may. */
export function hierarchyRefusal(input: HierarchyInput): HierarchyRefusal | null {
  if (input.targetId === input.actorId) return "self";
  if (input.targetId === input.botId) return "bot";
  if (input.targetId === input.ownerId) return "owner";
  // Someone who left the server has no roles left to outrank.
  if (input.targetTop === null) return null;
  // The owner outranks everyone, whatever their roles.
  if (input.actorId !== input.ownerId && input.targetTop >= input.actorTop) return "moderatorRank";
  if (input.botActs && input.targetTop >= input.botTop) return "botRank";
  if (input.isTimeout && input.targetIsAdmin) return "administrator";
  return null;
}
