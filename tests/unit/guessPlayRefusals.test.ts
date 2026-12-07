import { describe, expect, it, vi } from "vitest";

const rules = vi.hoisted(() => ({ serverRuleMessage: vi.fn(async () => "🚫 disabled"), isCommandDisabled: vi.fn(async () => false) }));
vi.mock("../../utils/serverRules", () => rules);

import "../../services/guessGame";
import { PlayerPanelService } from "../../services/playerPanel";
import { getComponentHandler } from "../../structs/componentRouter";
import { takeRefusal } from "../../services/telemetry/events";

describe("guessplay buttons", () => {
  it("notes a server-rule refusal so the press is not counted as playing", async () => {
    const interaction: any = {
      customId: "guessplay:panel",
      isButton: () => true,
      inCachedGuild: () => true,
      reply: vi.fn(async () => undefined)
    };
    const found = getComponentHandler(interaction.customId)!;
    await found.handler(interaction, found.args);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "🚫 disabled" }));
    expect(takeRefusal(interaction)).toBe("serverRule");
  });
});

describe("Stop the music and start the game, on a /guess start refused because music was playing", () => {
  const stopFor = vi.spyOn(PlayerPanelService.getInstance(), "stopFor");
  const press = (): any => ({
    customId: "guessplay:stop:top:5",
    isButton: () => true,
    inCachedGuild: () => true,
    guild: { id: "g1" },
    // Not in a voice channel: a game that gets as far as starting refuses with notInVoice.
    member: { voice: { channel: null } },
    reply: vi.fn(async () => undefined)
  });
  const run = (interaction: any) => {
    const found = getComponentHandler(interaction.customId)!;
    return found.handler(interaction, found.args);
  };

  it("says why the member may not stop the music, and starts nothing", async () => {
    rules.serverRuleMessage.mockResolvedValueOnce(null as any);
    stopFor.mockResolvedValueOnce("🔇 Join the voice channel");
    const interaction = press();

    await run(interaction);

    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "🔇 Join the voice channel" }));
    expect(takeRefusal(interaction)).toBe("stopRefused");
  });

  it("stops the music by the Stop button's rules, then starts the game", async () => {
    rules.serverRuleMessage.mockResolvedValueOnce(null as any);
    stopFor.mockResolvedValueOnce(null);
    const interaction = press();

    await run(interaction);

    expect(stopFor).toHaveBeenCalledWith(interaction);
    expect(takeRefusal(interaction)).toBe("notInVoice");
  });
});
