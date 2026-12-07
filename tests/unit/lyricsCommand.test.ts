import { describe, expect, it, vi } from "vitest";
import lyrics from "../../commands/lyrics";
import { takeRefusal } from "../../services/telemetry/events";

/** A /lyrics interaction outside a server with no query: nothing to look up. */
function emptyInteraction() {
  return {
    guildId: null,
    options: { getString: () => null, getBoolean: () => null },
    reply: vi.fn(async () => undefined)
  };
}

describe("/lyrics", () => {
  it("notes a refusal when there is no query and nothing playing", async () => {
    const interaction = emptyInteraction();
    await lyrics.execute(interaction as any);
    expect(interaction.reply).toHaveBeenCalledOnce();
    expect(takeRefusal(interaction)).toBe("needQuery");
  });
});
