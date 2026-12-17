/**
 * /leaderboard's paging and component ids. Pure.
 *
 * Ids carry everything a press needs, so old messages keep working after a
 * restart: `community:lb:<board>:<page>:<viewer>` for the page buttons and
 * `community:view:<viewer>` for the board menu. `viewer` is who the message
 * was made for: their position is the one at the bottom, so anyone else who
 * presses gets a copy of their own instead of changing it.
 */

export const NAMESPACE = "community";
/** The server stats view's value in the board picker (not a registered board). */
export const SERVER_VIEW = "server";
/** Board shown when none is picked, when registered. */
export const DEFAULT_BOARD = "listening";
export const PAGE_SIZE = 10;
/** Deepest page: the top 100 is plenty and keeps every read small. */
export const MAX_PAGES = 10;

/** 0-based page kept inside [0, MAX_PAGES - 1]. */
export function clampPage(page: number): number {
  return Number.isFinite(page) ? Math.min(MAX_PAGES - 1, Math.max(0, Math.floor(page))) : 0;
}

/** How many rows to read for a page: one more than it shows, to know if there is a next one. */
export function rowsToRead(page: number): number {
  return (clampPage(page) + 1) * PAGE_SIZE + 1;
}

/** The slice of the top rows a page shows, and whether a next page exists. */
export function pageOf<T>(rows: readonly T[], page: number): { rows: T[]; start: number; hasNext: boolean } {
  const start = clampPage(page) * PAGE_SIZE;
  return {
    rows: rows.slice(start, start + PAGE_SIZE),
    start,
    hasNext: rows.length > start + PAGE_SIZE && clampPage(page) < MAX_PAGES - 1
  };
}

const MEDALS = ["🥇", "🥈", "🥉"];

/** "🥇" for the podium, "`12.`" below it. */
export function placeLabel(rank: number): string {
  return MEDALS[rank - 1] ?? `\`${String(rank).padStart(2, " ")}.\``;
}

const ID_PART = /^[a-z0-9_-]{1,32}$/;
const SNOWFLAKE = /^\d{15,25}$/;

export function pageButtonId(board: string, page: number, viewerId: string): string {
  return `${NAMESPACE}:lb:${board}:${page}:${viewerId}`;
}

export function viewMenuId(viewerId: string): string {
  return `${NAMESPACE}:view:${viewerId}`;
}

export type CommunityAction =
  | { kind: "page"; board: string; page: number; viewerId: string }
  | { kind: "view"; viewerId: string };

/** The press a custom id's args (after `community:`) stand for; null for anything malformed. */
export function parseAction(args: readonly string[]): CommunityAction | null {
  const [kind, ...rest] = args;
  if (kind === "lb") {
    const [board, page, viewerId] = rest;
    if (!board || !ID_PART.test(board) || !SNOWFLAKE.test(viewerId ?? "")) return null;
    return { kind: "page", board, page: clampPage(Number(page)), viewerId };
  }
  if (kind === "view") {
    const [viewerId] = rest;
    return SNOWFLAKE.test(viewerId ?? "") ? { kind: "view", viewerId } : null;
  }
  return null;
}
