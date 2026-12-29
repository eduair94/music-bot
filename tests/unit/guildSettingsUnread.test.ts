import { describe, expect, it } from "vitest";
import { GuildSettingsService } from "../../services/guildSettings";

describe("a server's settings without the database", () => {
  it("are the defaults, and say that they are", async () => {
    const settings = await GuildSettingsService.getInstance().getSettings("g-unread");
    expect(settings.unread).toBe(true);
    expect(settings.levelUps).toBeUndefined();
  });
});
