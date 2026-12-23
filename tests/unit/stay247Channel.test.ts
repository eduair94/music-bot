import { beforeEach, describe, expect, it, vi } from "vitest";

// A 24/7 session restored after a restart had no text channel when /247 had
// been used in a voice channel's chat. Using /247 again saved the channel but
// left the running session without one, so its songs still had no player card.

const player = vi.hoisted(() => ({ nodes: { get: vi.fn(), create: vi.fn() } }));
vi.mock("../../services/discordPlayer", async (original) => ({
  ...(await original<object>()),
  DiscordPlayerService: { getInstance: () => ({ getPlayer: () => player, getQueue: () => null }) }
}));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: { getInstance: () => ({ getSettings: async () => ({}), updateSettings: async () => undefined }) }
}));

import { Stay247Service } from "../../services/stay247";

const guild = { id: "g1" } as any;
const voice = { id: "v1" } as any;
const queueWith = (metadata: object) => ({ metadata, options: {}, connection: {}, tracks: { size: 0 } }) as any;

beforeEach(() => vi.clearAllMocks());

describe("/247 on a session that runs already", () => {
  it("gives it the channel it did not have, and keeps the rest", async () => {
    const queue = queueWith({ autoplay: true });
    player.nodes.get.mockReturnValue(queue);
    await Stay247Service.getInstance().enable(guild, voice, voice, "u1");
    expect(queue.metadata).toMatchObject({ channel: voice, autoplay: true });
    expect(player.nodes.create).not.toHaveBeenCalled();
  });

  it("does not move the player of a session that has one", async () => {
    const text = { id: "t1" };
    const queue = queueWith({ channel: text });
    player.nodes.get.mockReturnValue(queue);
    await Stay247Service.getInstance().enable(guild, voice, voice, "u1");
    expect(queue.metadata.channel).toBe(text);
  });
});
