import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ready: true,
  calls: [] as Array<{ filter: unknown; update: any; options: unknown }>,
  failures: [] as unknown[]
}));

vi.mock("../../../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => h.ready }) } }));
vi.mock("../../../../modules/community/models/ListeningDay", () => ({
  ListeningDay: {
    updateOne: (filter: unknown, update: unknown, options: unknown) => ({
      exec: async () => {
        h.calls.push({ filter, update, options });
        const failure = h.failures.shift();
        if (failure) throw failure;
        return { acknowledged: true };
      }
    })
  }
}));

import { recordListeningMinute } from "../../../../modules/community/services/listeningDays";

const minute = { guildId: "g1", channelId: null, at: Date.UTC(2026, 11, 17, 9), artist: "Muse", userIds: ["111111111111111111"] };

beforeEach(() => {
  h.ready = true;
  h.calls.length = 0;
  h.failures.length = 0;
});

describe("recordListeningMinute", () => {
  it("upserts the server's day row", async () => {
    await recordListeningMinute(minute);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].filter).toEqual({ guildId: "g1", day: "2026-12-17" });
    expect(h.calls[0].options).toEqual({ upsert: true });
  });

  it("retries once when another bot created the row at the same moment", async () => {
    h.failures.push(Object.assign(new Error("dup"), { code: 11000 }));
    await recordListeningMinute(minute);
    expect(h.calls).toHaveLength(2);
  });

  it("never throws into the tracker", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    h.failures.push(new Error("down"));
    await expect(recordListeningMinute(minute)).resolves.toBeUndefined();
  });

  it("does nothing while the database is down", async () => {
    h.ready = false;
    await recordListeningMinute(minute);
    expect(h.calls).toEqual([]);
  });
});
