import { describe, expect, it } from "vitest";
import { NEW_SERVER_AUTOPLAY } from "../../../../shared/newServerDefaults";
import { GuildSettingsModel } from "./GuildSettings";

describe("dashboard GuildSettings model", () => {
  it("creates a new server's settings with the same autoplay default as the bot", () => {
    // The dashboard can store a server's settings before the bot ever does.
    expect(new GuildSettingsModel({ guildId: "1" }).toObject().autoplay).toBe(NEW_SERVER_AUTOPLAY);
    expect(NEW_SERVER_AUTOPLAY).toBe(true);
  });
});
