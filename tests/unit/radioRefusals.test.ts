import { describe, expect, it, vi } from "vitest";
import radio from "../../commands/radio";
import { takeRefusal } from "../../services/telemetry/events";

function interaction(options: Record<string, string | null> = {}) {
  return {
    guildId: "g1",
    user: { id: "u1" },
    member: { voice: { channel: null, channelId: null } },
    options: { getString: (name: string) => options[name] ?? null },
    reply: vi.fn(async () => undefined)
  };
}

describe("/radio refusals", () => {
  it("notes a refusal when more than one source is picked", async () => {
    const i = interaction({ song: "a", station: "lofi" });
    await radio.execute(i as any);
    expect(i.reply).toHaveBeenCalledOnce();
    expect(takeRefusal(i)).toBe("pickOne");
  });

  // AI radio outside voice waits for a join like /play: tests/unit/aiVoiceWait.test.ts.
});
