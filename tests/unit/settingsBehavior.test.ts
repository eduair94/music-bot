import { describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";
import settingsCommand from "../../commands/settings";
import { handleBehavior } from "../../commands/settings/configHandler";

/** A /settings behavior call with the given options set. */
function context(options: Record<string, boolean | number | null>, settings: Record<string, unknown> = {}) {
  const reply = vi.fn(async (_payload: any) => undefined);
  const updateSettings = vi.fn(async () => ({}));
  const interaction = {
    options: {
      getBoolean: (name: string) => (options[name] as boolean | undefined) ?? null,
      getInteger: (name: string) => (options[name] as number | undefined) ?? null
    },
    reply
  };
  const ctx = {
    interaction,
    guildId: "g1",
    settings: { announceNowPlaying: true, autoLeaveEmpty: true, autoLeaveTimeout: 300, ...settings },
    settingsService: { updateSettings }
  } as any;
  return { ctx, reply, updateSettings };
}

describe("/settings behavior tips", () => {
  it("offers a tips option on the behavior subcommand", () => {
    const behavior = (settingsCommand.data.toJSON() as any).options.find((o: any) => o.name === "behavior");
    expect(behavior.options.map((o: any) => o.name)).toContain("tips");
  });

  it("turns tips off", async () => {
    const { ctx, reply, updateSettings } = context({ tips: false });
    await handleBehavior(ctx);
    expect(updateSettings).toHaveBeenCalledWith("g1", { tips: false });
    expect(reply.mock.calls[0][0].content).toContain(en.settings.behavior.tipsSet.split("{value}")[0]);
  });

  it("shows tips as on when never set", async () => {
    const { ctx, reply, updateSettings } = context({});
    await handleBehavior(ctx);
    expect(updateSettings).not.toHaveBeenCalled();
    expect(reply.mock.calls[0][0].content).toContain(`${en.settings.view.tips}: ${en.settings.on}`);
  });
});
