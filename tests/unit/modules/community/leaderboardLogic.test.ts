import { describe, expect, it } from "vitest";
import {
  clampPage,
  MAX_PAGES,
  PAGE_SIZE,
  pageButtonId,
  pageOf,
  parseAction,
  placeLabel,
  rowsToRead,
  viewMenuId
} from "../../../../modules/community/services/leaderboardLogic";

const VIEWER = "111111111111111111";

describe("paging", () => {
  it("keeps pages inside the top 100", () => {
    expect(clampPage(-1)).toBe(0);
    expect(clampPage(NaN)).toBe(0);
    expect(clampPage(3.7)).toBe(3);
    expect(clampPage(99)).toBe(MAX_PAGES - 1);
  });

  it("reads one row past the page to know whether there is a next one", () => {
    expect(rowsToRead(0)).toBe(PAGE_SIZE + 1);
    const rows = Array.from({ length: 21 }, (_, i) => i);
    expect(pageOf(rows, 0)).toEqual({ rows: rows.slice(0, 10), start: 0, hasNext: true });
    expect(pageOf(rows, 1).hasNext).toBe(true);
    expect(pageOf(rows.slice(0, 20), 1).hasNext).toBe(false);
    expect(pageOf(rows, 5).rows).toEqual([]);
  });

  it("never offers a page past the last one", () => {
    const rows = Array.from({ length: 200 }, (_, i) => i);
    expect(pageOf(rows, MAX_PAGES - 1).hasNext).toBe(false);
  });

  it("puts medals on the podium only", () => {
    expect([1, 2, 3].map(placeLabel)).toEqual(["🥇", "🥈", "🥉"]);
    expect(placeLabel(4)).toBe("` 4.`");
    expect(placeLabel(12)).toBe("`12.`");
  });
});

describe("component ids", () => {
  it("round-trips a page button and the board menu", () => {
    const [, ...args] = pageButtonId("coins", 3, VIEWER).split(":");
    expect(parseAction(args)).toEqual({ kind: "page", board: "coins", page: 3, viewerId: VIEWER });
    const [, ...menu] = viewMenuId(VIEWER).split(":");
    expect(parseAction(menu)).toEqual({ kind: "view", viewerId: VIEWER });
  });

  it("stays under Discord's 100-character limit", () => {
    expect(pageButtonId("a".repeat(32), MAX_PAGES - 1, "9".repeat(20)).length).toBeLessThanOrEqual(100);
  });

  it("refuses malformed ids", () => {
    expect(parseAction(["lb", "Bad Board", "0", VIEWER])).toBeNull();
    expect(parseAction(["lb", "listening", "0", "me"])).toBeNull();
    expect(parseAction(["view"])).toBeNull();
    expect(parseAction(["other"])).toBeNull();
  });

  it("clamps the page of a stale or edited id", () => {
    expect(parseAction(["lb", "listening", "-1", VIEWER])).toMatchObject({ page: 0 });
    expect(parseAction(["lb", "listening", "999", VIEWER])).toMatchObject({ page: MAX_PAGES - 1 });
  });
});
