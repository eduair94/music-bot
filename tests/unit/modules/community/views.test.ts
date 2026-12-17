import { describe, expect, it, vi } from "vitest";

const A = "111111111111111111";
const B = "222222222222222222";
const VIEWER = "333333333333333333";
const CH = "444444444444444444";
const NOW = Date.UTC(2026, 11, 17, 12);

const days = vi.hoisted(() => ({ rows: null as unknown[] | null }));
vi.mock("../../../../modules/community/services/listeningDays", () => ({
  serverDays: async () =>
    days.rows ?? [{ day: "2026-12-16", minutes: 120, hours: { "21": 100, "9": 20 }, channels: { [CH]: 120 }, users: { [A]: 90, [B]: 30 } }]
}));
vi.mock("../../../../modules/community/services/plays", () => ({
  serverPlays: async () => ({
    total: 42,
    songs: [{ title: "Get Lucky [Official]", author: "Daft Punk", url: "https://youtu.be/x", plays: 7 }],
    artists: [{ key: "daft punk", name: "Daft Punk", plays: 12 }]
  })
}));
vi.mock("../../../../modules/community/services/taste", () => ({
  serverTaste: async (_guild: string, ids: string[]) =>
    new Map(
      ids.map((id, i) => [
        id,
        {
          artists: [
            { key: "muse", name: "Muse", minutes: 30 },
            { key: i ? "abba" : "daft punk", name: i ? "ABBA" : "Daft Punk", minutes: 30 }
          ],
          genres: [{ genre: "rock", minutes: 30 }],
          songs: new Map([["muse|uprising", { title: "Uprising", author: "Muse", url: "https://youtu.be/u", plays: 2 }]]),
          activeDays: 3,
          minutes: id === "333333333333333333" ? 5 : 60
        }
      ])
    )
}));

import { registerLeaderboard } from "../../../../structs/leaderboards";
import { buildBoardView, buildServerStatsView } from "../../../../modules/community/services/views";
import { buildMatchView } from "../../../../modules/community/services/matchView";

/** Every text in a container's JSON, joined. */
function textOf(json: any): string {
  const out: string[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (typeof node.content === "string") out.push(node.content);
    for (const value of Object.values(node)) walk(value);
  };
  walk(json);
  return out.join("\n");
}

const board = {
  id: "testcoins",
  nameKey: "community.board.listening.name",
  emoji: "🪙",
  unitKey: "community.board.listening.unit",
  top: async (_g: string, limit: number) => Array.from({ length: Math.min(limit, 14) }, (_, i) => ({ userId: `${100000000000000000 + i}`, value: 1000 - i })),
  rankOf: async (_g: string, userId: string) => (userId === VIEWER ? { rank: 42, value: 7 } : null)
};
registerLeaderboard(board);

describe("board view", () => {
  it("shows a page of rows, the viewer's own place, the board menu and paging", async () => {
    const view = await buildBoardView({ id: "g1", name: "Lounge" }, board, 0, VIEWER);
    const json = view.components[0].toJSON() as any;
    const text = textOf(json);
    expect(text).toContain("🪙 Listening · Lounge");
    expect(text).toContain("🥇 <@100000000000000000> · 1,000 XP");
    expect(text).toContain("You: **#42** · 7 XP");
    const rows = json.components.filter((c: any) => c.type === 1);
    expect(rows).toHaveLength(2);
    const buttons = rows[1].components;
    expect(buttons.map((b: any) => [b.custom_id, Boolean(b.disabled)])).toEqual([
      [`community:lb:testcoins:-1:${VIEWER}`, true],
      [`community:lb:testcoins:1:${VIEWER}`, false]
    ]);
  });

  it("ends the board on its last page", async () => {
    const json = (await buildBoardView({ id: "g1", name: "Lounge" }, board, 1, A)).components[0].toJSON() as any;
    const text = textOf(json);
    expect(text).toContain("`11.`");
    expect(text).toContain("You're not on this board yet.");
    const buttons = json.components.filter((c: any) => c.type === 1)[1].components;
    expect(buttons[1].disabled).toBe(true);
  });
});

describe("server stats view", () => {
  it("shows the last 30 days with the server picked in the menu", async () => {
    const json = (await buildServerStatsView({ id: "g1", name: "Lounge" }, VIEWER, NOW)).components[0].toJSON() as any;
    const text = textOf(json);
    expect(text).toContain("Lounge · last 30 days");
    expect(text).toContain("**2 h** listened");
    expect(text).toContain("**42** songs played");
    expect(text).toContain(`🥇 <@${A}> · 1.5 h`);
    expect(text).toContain("[Get Lucky Official](https://youtu.be/x)");
    expect(text).toContain("Daft Punk · 12×");
    expect(text).toContain(`<t:${Date.UTC(2026, 11, 17, 21) / 1000}:t>`);
    expect(text).toContain(`<#${CH}> · 2 h`);
    const menu = json.components.find((c: any) => c.type === 1).components[0];
    expect(menu.options.find((o: any) => o.default)?.value).toBe("server");
  });
});

describe("server stats before any listening minute", () => {
  it("shows the songs played and says where the hours will come from", async () => {
    days.rows = [];
    const text = textOf((await buildServerStatsView({ id: "g1", name: "Lounge" }, VIEWER, NOW)).components[0].toJSON());
    days.rows = null;
    expect(text).toContain("▶️ **42** songs played");
    expect(text).toContain("appear once people listen");
    expect(text).not.toContain("h listened");
  });
});

describe("match view", () => {
  it("scores two members and lists what they share", async () => {
    const result = await buildMatchView("g1", { id: A, name: "Ana", avatarUrl: "https://cdn/a.png" }, { id: B, name: "Bo", avatarUrl: "https://cdn/b.png" });
    expect(result.ok).toBe(true);
    const text = textOf(result.ok ? result.components[0].toJSON() : null);
    // Artists: half in common (Muse). Genres: all rock. Score = (50 + 100) / 2.
    expect(text).toContain("75% match");
    expect(text).toContain("**50%** of your listening");
    expect(text).toContain("• Muse");
    expect(text).toContain("[Uprising](https://youtu.be/u)");
  });

  it("says who needs more listening first", async () => {
    const result = await buildMatchView("g1", { id: A, name: "Ana", avatarUrl: "https://cdn/a.png" }, { id: VIEWER, name: "Vi", avatarUrl: "https://cdn/v.png" });
    expect(result).toEqual({ ok: false, short: [{ member: expect.objectContaining({ id: VIEWER }), minutes: 10 }] });
  });
});
