import { describe, expect, it, vi } from "vitest";

// A slash command handed to the fleet instance that serves the member's
// channel: the primary waits for that instance's answer and replies with it.

const sendToInstance = vi.hoisted(() => vi.fn(async (_options: Record<string, unknown>) => ({ status: "completed", message: "done" })));
vi.mock("../../services/fleet/bus", () => ({ sendToInstance }));
vi.mock("../../shared/services/redis", async (original) => ({ ...(await original<object>()), isRedisAvailable: async () => false }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isConnected: () => false }) } }));

import { runOnInstance } from "../../services/fleet/dispatcher";

function slash(): any {
  const interaction: any = {
    guildId: "g1",
    user: { id: "u1", username: "ana" },
    deferred: false,
    replied: false,
    deferReply: vi.fn(async () => {
      interaction.deferred = true;
    }),
    editReply: vi.fn(async () => undefined),
    reply: vi.fn(async () => undefined)
  };
  return interaction;
}

describe("runOnInstance", () => {
  it("waits the bus's usual time and answers in public by default", async () => {
    const interaction = slash();

    await runOnInstance(interaction, 2, { command: "skip" }, "⏭️");

    expect(interaction.deferReply).toHaveBeenCalledWith({});
    expect(sendToInstance).toHaveBeenLastCalledWith(expect.objectContaining({ command: "skip", instance: 2, timeoutMs: undefined }));
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("done") }));
  });

  it("waits longer for slow work and answers privately when asked", async () => {
    const interaction = slash();

    await runOnInstance(interaction, 2, { command: "partyvote" }, "🗳️", { timeoutMs: 25_000, ephemeral: true });

    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(sendToInstance).toHaveBeenLastCalledWith(expect.objectContaining({ command: "partyvote", timeoutMs: 25_000 }));
  });
});
