import { afterEach, describe, expect, it, vi } from "vitest";

// New servers start with autoplay on; servers that already had settings keep
// what they had (a stored document without the key has always meant "off").

import { GuildSettings } from "../../models/GuildSettings";
import { DatabaseService } from "../../services/database";
import { GuildSettingsService } from "../../services/guildSettings";
import { isSetUp } from "../../shared/quickSetup";

afterEach(() => vi.restoreAllMocks());

describe("autoplay for a new server", () => {
  it("is on in the settings a server gets when they are first stored", () => {
    expect(new GuildSettings({ guildId: "1" }).autoplay).toBe(true);
  });

  it("stays off for a stored document that never had the key (what the bot has always read there)", () => {
    expect(GuildSettingsService.getInstance().getDefaultSettings("1").autoplay).toBe(false);
  });

  it("is written as off into the documents that never had the key, once, before the new default can fill them in", async () => {
    vi.spyOn(DatabaseService.getInstance(), "isConnected").mockReturnValue(true);
    const updateMany = vi.spyOn(GuildSettings, "updateMany").mockResolvedValue({ modifiedCount: 33 } as any);

    const migrated = await GuildSettingsService.getInstance().migrateMissingAutoplay();

    expect(migrated).toBe(33);
    expect(updateMany).toHaveBeenCalledWith({ autoplay: { $exists: false } }, { $set: { autoplay: false } });
  });

  it("does not make a server count as set up, whichever way it is stored", () => {
    // A stored false is the old default and a stored true the new one: neither is a choice.
    expect(isSetUp({ autoplay: true })).toBe(false);
    expect(isSetUp({ autoplay: false })).toBe(false);
  });
});
