import { describe, expect, it, vi } from "vitest";
import radio, { startAiRadio } from "../../commands/radio";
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

  it("notes a refusal when AI radio is asked outside a voice channel", async () => {
    const i = interaction();
    await startAiRadio(i as any, "rainy day jazz");
    expect(i.reply).toHaveBeenCalledOnce();
    expect(takeRefusal(i)).toBe("notInVoice");
  });
});
