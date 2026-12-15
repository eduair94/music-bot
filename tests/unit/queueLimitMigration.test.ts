import { afterEach, describe, expect, it, vi } from "vitest";

const bus = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock("../../services/settingsBus", () => ({ publishSettingsChanged: bus.publish, startSettingsInvalidation: vi.fn() }));

// The queue limit default went from 100 to 500. Servers that never chose a
// limit move to the new one, once; a limit someone chose stays.

import { BotEvent } from "../../models/BotEvent";
import { GuildSettings } from "../../models/GuildSettings";
import { DatabaseService } from "../../services/database";
import { GuildSettingsService } from "../../services/guildSettings";
import { DEFAULT_MAX_QUEUE_SIZE, OLD_DEFAULT_MAX_QUEUE_SIZE } from "../../shared/queueLimits";
import { isSetUp } from "../../shared/quickSetup";

afterEach(() => {
  vi.restoreAllMocks();
  bus.publish.mockReset();
});

describe("queue limit for a new server", () => {
  it("is the new default, stored with the mark that its number is a choice from now on", () => {
    const doc = new GuildSettings({ guildId: "1" });
    expect(doc.maxQueueSize).toBe(DEFAULT_MAX_QUEUE_SIZE);
    expect((doc as any).queueLimitMigrated).toBe(true);
    expect(GuildSettingsService.getInstance().getDefaultSettings("1").maxQueueSize).toBe(DEFAULT_MAX_QUEUE_SIZE);
  });

  it("does not make a server count as set up, at the old or the new default", () => {
    expect(isSetUp({ maxQueueSize: DEFAULT_MAX_QUEUE_SIZE })).toBe(false);
    expect(isSetUp({ maxQueueSize: OLD_DEFAULT_MAX_QUEUE_SIZE })).toBe(false);
    expect(isSetUp({ maxQueueSize: 250 })).toBe(true);
  });
});

describe("migrateQueueLimit", () => {
  function stubDb(audited: string[], ranSettingsQueue: string[]) {
    vi.spyOn(DatabaseService.getInstance(), "isConnected").mockReturnValue(true);
    const auditDistinct = vi.fn(async () => audited);
    vi.spyOn(GuildSettings, "db", "get").mockReturnValue({ collection: () => ({ distinct: auditDistinct }) } as any);
    const eventsDistinct = vi.spyOn(BotEvent, "distinct").mockResolvedValue(ranSettingsQueue as any);
    // The servers the move applies to, read first so other processes can be told.
    const settingsDistinct = vi.spyOn(GuildSettings, "distinct").mockResolvedValue(["g1", "g2"] as any);
    const updateMany = vi
      .spyOn(GuildSettings, "updateMany")
      .mockResolvedValueOnce({ modifiedCount: 58 } as any)
      .mockResolvedValueOnce({ modifiedCount: 4 } as any);
    return { auditDistinct, eventsDistinct, settingsDistinct, updateMany };
  }

  it("moves servers still on the old default that nobody set by hand, then marks every older document as looked at", async () => {
    const { auditDistinct, eventsDistinct, settingsDistinct, updateMany } = stubDb(["g-dash"], ["g-slash"]);

    const moved = await GuildSettingsService.getInstance().migrateQueueLimit();

    expect(moved).toBe(58);
    expect(auditDistinct).toHaveBeenCalledWith("guildId", { summary: /maxQueueSize/ });
    expect(eventsDistinct).toHaveBeenCalledWith("guildId", { kind: "command", command: "settings", subcommand: "queue" });
    const toMove = { queueLimitMigrated: { $exists: false }, maxQueueSize: OLD_DEFAULT_MAX_QUEUE_SIZE, guildId: { $nin: ["g-dash", "g-slash"] } };
    expect(settingsDistinct).toHaveBeenCalledWith("guildId", toMove);
    expect(updateMany).toHaveBeenNthCalledWith(
      1,
      { ...toMove, guildId: { $in: ["g1", "g2"] } },
      { $set: { maxQueueSize: DEFAULT_MAX_QUEUE_SIZE, queueLimitMigrated: true } }
    );
    // Afterwards a 100 in any document is somebody's choice: the next boot changes nothing.
    expect(updateMany).toHaveBeenNthCalledWith(2, { queueLimitMigrated: { $exists: false } }, { $set: { queueLimitMigrated: true } });
    // Fleet and private-bot processes drop their cached copy (5 min) like after a dashboard change.
    expect(bus.publish.mock.calls).toEqual([
      ["g1", ["maxQueueSize"]],
      ["g2", ["maxQueueSize"]]
    ]);
  });

  it("does nothing without the database", async () => {
    vi.spyOn(DatabaseService.getInstance(), "isConnected").mockReturnValue(false);
    const updateMany = vi.spyOn(GuildSettings, "updateMany");
    expect(await GuildSettingsService.getInstance().migrateQueueLimit()).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("leaves everything as it was when it cannot tell who chose a limit", async () => {
    vi.spyOn(DatabaseService.getInstance(), "isConnected").mockReturnValue(true);
    vi.spyOn(GuildSettings, "db", "get").mockReturnValue({ collection: () => ({ distinct: async () => [] }) } as any);
    vi.spyOn(BotEvent, "distinct").mockRejectedValue(new Error("down"));
    const updateMany = vi.spyOn(GuildSettings, "updateMany");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await GuildSettingsService.getInstance().migrateQueueLimit()).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
