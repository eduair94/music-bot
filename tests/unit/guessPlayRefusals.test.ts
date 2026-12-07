import { describe, expect, it, vi } from "vitest";

const rules = vi.hoisted(() => ({ serverRuleMessage: vi.fn(async () => "🚫 disabled"), isCommandDisabled: vi.fn(async () => false) }));
vi.mock("../../utils/serverRules", () => rules);

import "../../services/guessGame";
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
