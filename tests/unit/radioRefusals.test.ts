import { describe, expect, it, vi } from "vitest";
import radio from "../../commands/radio";
import { STATION_IDS } from "../../services/radioLogic";
import { takeRefusal } from "../../services/telemetry/events";
import { MessageFlags } from "discord.js";
import en from "../../locales/en.json";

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

  // 2026-12-30: the first command of a new server was /radio; it was told that nothing played,
  // tried one more command and removed the bot two minutes later.
  it("offers the stations when nothing plays to base a radio on", async () => {
    const i = interaction();
    await radio.execute(i as any);
    expect(takeRefusal(i)).toBe("noQueue");
    const reply = (i.reply.mock.calls as any[])[0][0];
    expect(reply.flags).toBe(MessageFlags.Ephemeral);
    expect(reply.content).toContain(en.radio.noQueue);
    const menu = reply.components[0].toJSON().components[0];
    expect(menu.custom_id).toBe("radio:station:radio");
    expect(menu.options.map((o: any) => o.value)).toEqual(STATION_IDS);
  });

  // AI radio outside voice waits for a join like /play: tests/unit/aiVoiceWait.test.ts.
});
