import { beforeEach, describe, expect, it, vi } from "vitest";

/** In-memory stand-ins for the two collections writeProfile touches, with Mongo's rev-match semantics. */
const db = vi.hoisted(() => {
  const profiles = new Map<string, Record<string, any>>();
  const guildXp = new Map<string, { xp: number; minutes: number }>();
  /** Runs once between a read and the write that follows it (a concurrent writer). */
  const hooks: { beforeWrite: (() => void) | null; guildErrors: unknown[] } = { beforeWrite: null, guildErrors: [] };
  const take = () => {
    const hook = hooks.beforeWrite;
    hooks.beforeWrite = null;
    hook?.();
  };
  return {
    profiles,
    guildXp,
    hooks,
    ListenerProfile: {
      findOne: (q: { userId: string }) => ({
        lean: () => ({ exec: async () => (profiles.has(q.userId) ? structuredClone(profiles.get(q.userId)) : null) })
      }),
      create: async (doc: Record<string, any>) => {
        take();
        if (profiles.has(doc.userId)) throw Object.assign(new Error("dup"), { code: 11000 });
        profiles.set(doc.userId, structuredClone(doc));
      },
      updateOne: (q: { userId: string; rev: number }, u: { $set: Record<string, any>; $inc: { rev: number } }) => ({
        exec: async () => {
          take();
          const row = profiles.get(q.userId);
          if (!row || (row.rev ?? 0) !== q.rev) return { matchedCount: 0 };
          Object.assign(row, structuredClone(u.$set));
          row.rev = (row.rev ?? 0) + u.$inc.rev;
          return { matchedCount: 1 };
        }
      })
    },
    ListenerGuildXp: {
      updateOne: (q: { guildId: string; userId: string }, u: { $inc: { xp: number; minutes: number } }) => ({
        exec: async () => {
          if (hooks.guildErrors.length) throw hooks.guildErrors.shift();
          const key = `${q.guildId}:${q.userId}`;
          const row = guildXp.get(key) ?? { xp: 0, minutes: 0 };
          row.xp += u.$inc.xp;
          row.minutes += u.$inc.minutes;
          guildXp.set(key, row);
        }
      })
    }
  };
});

vi.mock("../../models/ListenerProfile", () => ({
  ListenerProfile: db.ListenerProfile,
  ListenerGuildXp: db.ListenerGuildXp
}));

import { applyListenMinute, applyRequest } from "../../services/levels/logic";
import { statsOf, writeProfile } from "../../services/levels/store";

const DAY = "2026-12-16";
const minute = (userId = "u1") =>
  writeProfile({ userId, username: "eve", guildId: "g1", day: DAY, update: (s) => applyListenMinute(s, { artist: "Muse", newSong: true }, DAY) });

beforeEach(() => {
  db.profiles.clear();
  db.guildXp.clear();
  db.hooks.beforeWrite = null;
});

describe("writeProfile", () => {
  it("creates the profile on the first minute and credits the server", async () => {
    const award = await minute();
    expect(award?.gained).toBe(11);
    expect(db.profiles.get("u1")).toMatchObject({ xp: 11, minutes: 1, songs: 1, rev: 1, username: "eve" });
    expect(db.guildXp.get("g1:u1")).toEqual({ xp: 11, minutes: 1 });
  });

  it("re-reads and re-applies when another bot wrote in between, so no XP is lost", async () => {
    await minute();
    // A request lands between this minute's read and its write.
    db.hooks.beforeWrite = () => {
      const row = db.profiles.get("u1")!;
      const { stats } = applyRequest(statsOf(row as any, DAY), DAY);
      Object.assign(row, stats);
      row.rev += 1;
    };
    await minute();
    expect(db.profiles.get("u1")).toMatchObject({ xp: 11 + 3 + 1, minutes: 2, requests: 1, rev: 3 });
  });

  it("retries a first write that lost the race to create the row", async () => {
    db.hooks.beforeWrite = () => db.profiles.set("u1", { userId: "u1", xp: 5, day: DAY, minutes: 0, artists: [], rev: 1, lastListenDay: DAY, streak: 1 });
    const award = await minute();
    expect(award?.gained).toBe(1);
    expect(db.profiles.get("u1")).toMatchObject({ xp: 6, rev: 2 });
  });

  it("past the daily cap, still adds the minute to the server's hours but no XP", async () => {
    db.profiles.set("u1", { userId: "u1", xp: 500, day: DAY, listenXpToday: 240, lastListenDay: DAY, streak: 1, minutes: 300, artists: [], rev: 4 });
    const award = await minute();
    expect(award?.gained).toBe(0);
    expect(db.guildXp.get("g1:u1")).toEqual({ xp: 0, minutes: 1 });
    expect(db.profiles.get("u1")!.minutes).toBe(301);
  });
});

describe("statsOf", () => {
  it("fills a missing profile with zeros for the day", () => {
    expect(statsOf(null, DAY)).toMatchObject({ xp: 0, day: DAY, streak: 0, lastListenDay: null, artists: [] });
  });
});

it("a request adds XP to the server but no minutes", async () => {
  db.profiles.clear();
  db.guildXp.clear();
  await writeProfile({ userId: "u2", username: "r", guildId: "g1", day: DAY, update: (s) => applyRequest(s, DAY) });
  expect(db.guildXp.get("g1:u2")).toEqual({ xp: 3, minutes: 0 });
});

it("keeps the stored name when the writer does not know it", async () => {
  const write = (username: string) =>
    writeProfile({ userId: "named", username, guildId: null, day: DAY, update: (stats) => applyRequest(stats, DAY) });
  await write("rook");
  await write("");
  expect(db.profiles.get("named")!.username).toBe("rook");
});

describe("the server's share of an award", () => {
  const minute = () => writeProfile({ userId: "a", username: "a", guildId: "g1", day: DAY, update: (s) => applyListenMinute(s, { artist: null, newSong: false }, DAY) });

  it("failing never says the XP was not stored, or the caller would pay it again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    db.hooks.guildErrors = [new Error("down")];
    expect(await minute()).toMatchObject({ gained: 11 });
    expect(db.profiles.get("a")!.xp).toBe(11);
  });

  it("is tried again when another bot created the row first", async () => {
    db.hooks.guildErrors = [Object.assign(new Error("dup"), { code: 11000 })];
    await minute();
    expect(db.guildXp.get("g1:a")).toEqual({ xp: 11, minutes: 1 });
  });
});
