import { GatewayIntentBits, LimitedCollection, type Presence } from "discord.js";
import { afterEach, describe, expect, it } from "vitest";
import { markFollowed, unmarkFollowed } from "../../services/follow/registry";
import { clientOptions, presenceWorthKeeping } from "../../utils/gateway";

const GUILD = "100000000000000001";
const spotify = { type: 2, name: "Spotify", syncId: "abc", details: "Song", state: "Artist", assets: null, timestamps: null };

function presence(userId: string, { activities = [] as unknown[] } = {}): Presence {
  return { userId, activities, guild: { id: GUILD } } as unknown as Presence;
}

describe("clientOptions", () => {
  afterEach(() => unmarkFollowed(GUILD, "1"));

  it("without presence asks only for guilds and voice states, nothing else changes", () => {
    expect(clientOptions(false)).toEqual({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  });

  it("with presence adds the intent, a filtered presence cache and a sweeper", () => {
    const options = clientOptions(true, (p) => p.userId === "keep");
    expect(options.intents).toEqual([GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildPresences]);

    const cache = options.makeCache!({ name: "PresenceManager" } as never, {} as never, { name: "PresenceManager" } as never) as LimitedCollection<string, Presence>;
    cache.set("keep", presence("keep"));
    cache.set("drop", presence("drop"));
    expect([...cache.keys()]).toEqual(["keep"]);

    const messages = options.makeCache!({ name: "MessageManager" } as never, {} as never, { name: "MessageManager" } as never) as LimitedCollection<string, unknown>;
    expect(messages.maxSize).toBe(200);

    const filter = (options.sweepers!.presences as { filter: () => (value: Presence) => boolean }).filter();
    expect(filter(presence("drop"))).toBe(true);
    expect(filter(presence("keep"))).toBe(false);
  });

  it("keeps the followed member and Spotify listeners, drops everyone else", () => {
    markFollowed(GUILD, "1");
    expect(presenceWorthKeeping(presence("1"))).toBe(true);
    expect(presenceWorthKeeping(presence("2", { activities: [spotify] }))).toBe(true);
    expect(presenceWorthKeeping(presence("3", { activities: [{ type: 0, name: "A game" }] }))).toBe(false);
    expect(presenceWorthKeeping(presence("4", { activities: [{ ...spotify, name: "Apple Music" }] }))).toBe(false);
    expect(presenceWorthKeeping({ userId: "5", activities: [], guild: null } as unknown as Presence)).toBe(false);
  });
});
