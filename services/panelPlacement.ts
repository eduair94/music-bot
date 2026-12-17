import type { PanelRef } from "./resume/logic";

/**
 * Where a new song's player panel goes. Normally it moves to the bottom of
 * the session's channel (edited in place only while it is still the last
 * message there). With a pinned player channel (/settings player) it lives
 * in that channel and is edited in place, wherever the chat has moved.
 */
export type PanelPlacement = "edit" | "post";

export function panelPlacement(p: {
  existing: PanelRef | null;
  channelId: string;
  /** The channel's last message id. */
  lastMessageId: string | null;
  pinned: boolean;
}): PanelPlacement {
  if (!p.existing || p.existing.channelId !== p.channelId) return "post";
  if (p.pinned) return "edit";
  return p.lastMessageId === p.existing.messageId ? "edit" : "post";
}

/** The pinned player channel, unless it is unset or the one the command was used in (then the panel moves there as usual). */
export function pinnedElsewhere(playerChannelId: string | null | undefined, hereId: string | null): string | null {
  return playerChannelId && playerChannelId !== hereId ? playerChannelId : null;
}
