import { beforeEach, describe, expect, it, vi } from "vitest";

const bus = vi.hoisted(() => ({ fromOutside: (_guildId: string) => undefined as void }));
vi.mock("../../services/settingsBus", () => ({
  publishSettingsChanged: vi.fn(),
  startSettingsInvalidation: vi.fn(async (onChange: (guildId: string) => void) => void (bus.fromOutside = onChange))
}));

import { GuildSettingsService } from "../../services/guildSettings";

const service = GuildSettingsService.getInstance();
const heard = vi.fn();
service.onChange(heard);
beforeEach(() => void heard.mockReset());

describe("hearing that a server's settings changed", () => {
  it("happens after the change can be read", async () => {
    let seen: boolean | undefined;
    heard.mockImplementation(async (guildId: string) => (seen = (await service.getSettings(guildId)).levelUps));
    await service.updateSettings("g1", { levelUps: false });
    expect(heard.mock.calls).toEqual([["g1"]]);
    await vi.waitFor(() => expect(seen).toBe(false));
  });

  it("happens on a reset, and on a change made on the dashboard or by another bot", async () => {
    await service.resetSettings("g2");
    await service.listenForChanges();
    bus.fromOutside("g3");
    expect(heard.mock.calls).toEqual([["g2"], ["g3"]]);
  });

  it("does not let one listener's failure undo the change", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    heard.mockImplementation(() => {
      throw new Error("boom");
    });
    expect((await service.updateSettings("g4", { levelUps: false }))?.levelUps).toBe(false);
    expect(error).toHaveBeenCalled();
  });
});
