import { describe, expect, it, vi } from "vitest";

// A server with only the main Bypass, playing for people in one channel: a
// member in another channel asks for music and no bot can come. The member
// is told so (and offered the other bots); the command still "succeeds", so
// without a noted refusal the telemetry shows a /play that worked.

vi.mock("../../utils/instance", async (original) => ({ ...(await original<object>()), isPrimary: true }));
vi.mock("../../shared/fleet", async (original) => ({
  ...(await original<object>()),
  fleetEnabled: () => true,
  configuredInstances: () => [
    { instance: 1, name: "Bypass", applicationId: "app1", premium: false },
    { instance: 2, name: "Bypass 2", applicationId: "app2", premium: false }
  ]
}));
vi.mock("../../shared/services/redis", async (original) => ({ ...(await original<object>()), isRedisAvailable: async () => false }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isConnected: () => false }) } }));
vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ getQueue: () => ({ deleted: false, currentTrack: { title: "a song" } }) }) },
  isGuessGameQueue: () => false
}));

import { dispatchPlay } from "../../services/fleet/dispatcher";
import { takeRefusal } from "../../services/telemetry/events";

const listening = { filter: () => ({ size: 2 }) };

function interaction() {
  const guild = {
    id: "g1",
    members: {
      me: { voice: { channelId: "voiceA", channel: { id: "voiceA", members: listening } } },
      cache: { has: () => false },
      fetch: async () => {
        throw new Error("not a member");
      }
    },
    voiceStates: { cache: { get: () => undefined } },
    channels: { cache: { get: () => null } }
  };
  return {
    guild,
    guildId: "g1",
    user: { id: "u1" },
    member: { voice: { channel: { id: "voiceB" }, channelId: "voiceB" } },
    memberPermissions: { has: () => true },
    deferred: false,
    replied: false,
    reply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined)
  };
}

describe("a play request no bot of the fleet can take", () => {
  it("is answered here and noted as refused", async () => {
    const i = interaction();

    const answeredHere = await dispatchPlay({ interaction: i as any, query: "a song" });

    expect(answeredHere).toBe(true);
    expect(i.reply).toHaveBeenCalledOnce();
    expect(takeRefusal(i)).toBe("noBotFree");
  });

  it("takes away a public reply that was deferred and is still thinking, and refuses in private", async () => {
    // The AI commands defer before the song is routed.
    const i = { ...interaction(), deferred: true, deleteReply: vi.fn(async () => undefined) };

    await dispatchPlay({ interaction: i as any, query: "a song" });

    expect(i.deleteReply).toHaveBeenCalledOnce();
    expect(i.editReply).not.toHaveBeenCalled();
    expect(i.followUp).toHaveBeenCalledWith(expect.objectContaining({ flags: 64 }));
  });
});
