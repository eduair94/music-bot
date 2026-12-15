import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A /search pick turns the results card into a "picked" card (Components V2)
// and then plays each pick through /play's pipeline, whose answers edit that
// message. Discord takes no `content` on a Components V2 message, so a text
// answer (not in voice, queue full, no results) was refused and swallowed:
// the member saw their pick and nothing else.

const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, (interaction: unknown, args: string[]) => Promise<unknown>>() }));
vi.mock("../../structs/componentRouter", () => ({
  registerComponentHandler: (prefix: string, handler: (interaction: unknown, args: string[]) => Promise<unknown>) => handlers.set(prefix, handler)
}));
vi.mock("../../services/fleet/dispatcher", () => ({ dispatchPlay: vi.fn(async () => false) }));
vi.mock("../../services/guildSettings", () => ({ GuildSettingsService: { getInstance: () => ({}) } }));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: vi.fn(async () => false), premiumFeaturesOf: vi.fn(async () => new Set()) }));
vi.mock("../../services/youtubeSearch", async (original) => ({
  ...(await original<object>()),
  searchYouTube: vi.fn(async () => [
    { id: "v1", title: "First song", author: "Someone", url: "https://www.youtube.com/watch?v=v1", durationText: "3:00" },
    { id: "v2", title: "Second song", author: "Someone", url: "https://www.youtube.com/watch?v=v2", durationText: "4:00" }
  ])
}));
vi.mock("../../utils/playFlow", async (original) => {
  const real = await original<typeof import("../../utils/playFlow")>();
  return {
    ...real,
    // The pipeline refuses (here: always), and answers in text as it does for a refusal.
    runPlay: vi.fn(async ({ interaction }: { interaction: never }) => {
      await real.answer(interaction, { content: "🔇 You need to be in a voice channel." }, true);
      return null;
    })
  };
});

import search from "../../commands/search";
import { answer, runPlay } from "../../utils/playFlow";

const V2 = MessageFlags.IsComponentsV2;

function slash() {
  const i = {
    guildId: "g1",
    user: { id: "u1" },
    options: { getString: () => "some song" },
    deferred: false,
    replied: false,
    deferReply: vi.fn(async () => {
      i.deferred = true;
    }),
    editReply: vi.fn(async (_body: Record<string, unknown>) => undefined)
  };
  return i;
}

function pick(customId: string, values: string[]) {
  const i = {
    guildId: "g1",
    user: { id: "u1" },
    values,
    deferred: false,
    replied: false,
    isStringSelectMenu: () => true,
    inCachedGuild: () => true,
    update: vi.fn(async () => {
      i.replied = true;
    }),
    reply: vi.fn(async () => undefined),
    editReply: vi.fn(async (_body: Record<string, unknown>) => undefined)
  };
  return { i, args: customId.split(":").slice(1) };
}

/** The select menu's custom id on the results card. */
function menuId(card: Record<string, unknown>): string {
  return JSON.stringify((card.components as { toJSON(): unknown }[])[0].toJSON()).match(/"custom_id":"(search:[^"]+)"/)![1];
}

beforeEach(() => vi.clearAllMocks());

describe("a /search pick the pipeline refuses", () => {
  it("shows the refusal on the picked card, as a Components V2 text", async () => {
    const command = slash();
    await search.execute(command as any);
    const { i, args } = pick(menuId(command.editReply.mock.calls[0][0]), ["v1"]);

    await handlers.get("search")!(i, args);

    const last = i.editReply.mock.calls.at(-1)![0];
    expect(last.flags).toBe(V2);
    expect(last).not.toHaveProperty("content");
    expect(JSON.stringify((last.components as { toJSON(): unknown }[])[0].toJSON())).toContain("You need to be in a voice channel.");
  });

  it("asks the fleet to answer with a private follow-up: the picked card is no place for its text", async () => {
    const command = slash();
    await search.execute(command as any);
    const { i, args } = pick(menuId(command.editReply.mock.calls[0][0]), ["v1", "v2"]);

    await handlers.get("search")!(i, args);

    expect(vi.mocked(runPlay).mock.calls.map(([request]) => (request as { followUp?: boolean }).followUp)).toEqual([true, true]);
  });
});

describe("answers over a Components V2 reply", () => {
  it("stay text over a text reply", async () => {
    const i = slash();
    i.deferred = true;

    await answer(i as any, { content: "plain" });

    expect(i.editReply.mock.calls[0][0]).toMatchObject({ content: "plain" });
  });

  it("go in a container once an answer made the reply a card", async () => {
    const i = slash();
    i.deferred = true;

    await answer(i as any, { components: [], flags: V2 });
    await answer(i as any, { content: "now text" });

    const second = i.editReply.mock.calls[1][0];
    expect(second.flags).toBe(V2);
    expect(second).not.toHaveProperty("content");
  });
});
