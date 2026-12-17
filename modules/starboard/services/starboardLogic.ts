/**
 * The rules of the starboard (services/starboard.ts), free of Discord and
 * Mongo so they are tested on their own: which emoji counts, how many stars
 * a message has, what to do with its board post, and the header line.
 */

export const DEFAULT_THRESHOLD = 3;
export const MIN_THRESHOLD = 1;
export const MAX_THRESHOLD = 100;
export const DEFAULT_EMOJI = "⭐";
/** Discord returns at most this many reactors per request; above it the count is estimated. */
export const MAX_REACTOR_FETCH = 100;

/**
 * A configured emoji: a unicode one ("⭐") or a custom one, stored as
 * "name:id" ("a:name:id" when animated, so the header shows it moving).
 */
export interface StarEmoji {
  stored: string;
  /** How it is written in a message. */
  display: string;
}

const CUSTOM = /^<(a?):(\w{2,32}):(\d{17,20})>$/;
const EMOJI_PART = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[\u200D\uFE0F\u20E3#*0-9])+$/u;
const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Presentation}/u;

/** "⭐", "<:star:123…>" or "<a:star:123…>" → the emoji; null for plain text and anything else. */
export function parseStarEmoji(input: string): StarEmoji | null {
  const text = input.trim();
  const custom = CUSTOM.exec(text);
  if (custom) {
    const [, animated, name, id] = custom;
    return { stored: `${animated ? "a:" : ""}${name}:${id}`, display: text };
  }
  if (!text || text.length > 32 || !EMOJI_PART.test(text) || !PICTOGRAPH.test(text)) return null;
  return { stored: text, display: text };
}

/** A stored emoji as written in a message. */
export function displayEmoji(stored: string): string {
  const parts = stored.split(":");
  if (parts.length === 3) return `<a:${parts[1]}:${parts[2]}>`;
  if (parts.length === 2) return `<:${parts[0]}:${parts[1]}>`;
  return stored;
}

const withoutVariation = (text: string) => text.replace(/\uFE0F/g, "");

/** Whether a reaction's emoji is the configured one: custom ones by id, unicode ones by text (variation selector ignored). */
export function emojiMatches(stored: string, reaction: { id: string | null; name: string | null }): boolean {
  const parts = stored.split(":");
  if (parts.length > 1) return reaction.id !== null && reaction.id === parts[parts.length - 1];
  return reaction.id === null && reaction.name !== null && withoutVariation(reaction.name) === withoutVariation(stored);
}

/**
 * Whether the exact reactor list is worth a request: only when the message
 * could be on the board (it is already, or the raw count reaches the
 * threshold), and the list fits in one page.
 */
export function shouldFetchReactors(raw: number, threshold: number, posted: boolean): boolean {
  return raw > 0 && raw <= MAX_REACTOR_FETCH && (posted || raw >= threshold);
}

export interface StarCountInput {
  /** The reaction's count as Discord reports it (everyone, bots included). */
  raw: number;
  /** Who reacted, when fetched (shouldFetchReactors); null otherwise. */
  reactors: readonly { id: string; bot: boolean }[] | null;
  authorId: string;
  selfStar: boolean;
}

/**
 * Stars that count: people only, and not the author unless self-stars are
 * allowed. Without the reactor list: the raw count, less one for the author
 * above one page (the author may well have starred; a guess that errs low),
 * or as is below it (only used when it can't reach the threshold anyway).
 */
export function countStars({ raw, reactors, authorId, selfStar }: StarCountInput): number {
  if (reactors) return reactors.filter((r) => !r.bot && (selfStar || r.id !== authorId)).length;
  if (raw > MAX_REACTOR_FETCH && !selfStar) return raw - 1;
  return Math.max(0, raw);
}

export type StarboardAction = "post" | "update" | "remove" | "none";

/**
 * What to do with a message's board post. `current`: the count its header
 * shows now (posted only), so an unchanged count edits nothing.
 */
export function starboardAction(state: {
  stars: number;
  threshold: number;
  posted: boolean;
  removeBelow: boolean;
  current?: number;
}): StarboardAction {
  const { stars, threshold, posted, removeBelow, current } = state;
  if (!posted) return stars >= threshold ? "post" : "none";
  if (stars < threshold && removeBelow) return "remove";
  return stars === current ? "none" : "update";
}

/**
 * Age-restricted messages stay out of a channel that isn't: they are
 * reposted only when the server allows it and the board is age-restricted too.
 */
export function nsfwAllowed(sourceNsfw: boolean, allowNsfw: boolean, boardNsfw: boolean): boolean {
  return !sourceNsfw || (allowNsfw && boardNsfw);
}

/** Whether stars in this channel (or a thread of it) count. */
export function channelCounts(
  config: { channelId: string; ignoredChannelIds: readonly string[] },
  channelId: string,
  parentId: string | null
): boolean {
  if (channelId === config.channelId || parentId === config.channelId) return false;
  return !config.ignoredChannelIds.includes(channelId) && !(parentId && config.ignoredChannelIds.includes(parentId));
}

/** "⭐ **5** · <#123> · [Jump to message](url)": the line above the forwarded message. */
export function headerLine(state: { emoji: string; stars: number; channelId: string; url: string; jumpLabel: string }): string {
  return `${displayEmoji(state.emoji)} **${state.stars}** · <#${state.channelId}> · [${state.jumpLabel}](${state.url})`;
}
