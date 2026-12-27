import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ status: "starting" as string | null }));
const replace = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("../../models/LinkedBot", () => ({
  LinkedBot: {
    updateOne: async (_filter: unknown, update: { status?: string }) => {
      if (update.status) db.status = update.status;
    },
    findOne: () => ({ lean: async () => (db.status ? { status: db.status } : null) })
  }
}));
vi.mock("../../models/PatreonUser", () => ({ PatreonUser: {} }));
vi.mock("../../services/resume/sessions", () => ({ mongoResumeStore: { replace } }));

import { BotManagerService } from "../../services/botManager";

const manager = BotManagerService.getInstance();
const start = vi.spyOn(manager, "startBot").mockResolvedValue({ success: true });
/** What the timer does once the wait after a crash is over. */
const waitIsOver = () => (manager as unknown as { restartCrashed(botId: string): Promise<void> }).restartCrashed("bot-9");

beforeEach(() => {
  db.status = "starting";
  start.mockClear();
  replace.mockClear();
});

describe("a private bot that crashed", () => {
  it("starts again after the wait, its stored music kept", async () => {
    await waitIsOver();
    expect(start).toHaveBeenCalledWith("bot-9");
    expect(replace).not.toHaveBeenCalled();
  });

  it("stays stopped, without its music, when its owner stopped it meanwhile", async () => {
    await manager.stopBot("bot-9");
    await waitIsOver();
    expect(start).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("bot-9", []);
  });

  it("keeps its music when only the primary goes down, and is not started once removed", async () => {
    await manager.stopBot("bot-9", "offline");
    expect(replace).not.toHaveBeenCalled();
    db.status = null;
    await waitIsOver();
    expect(start).not.toHaveBeenCalled();
  });
});
