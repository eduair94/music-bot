import { beforeEach, describe, expect, it, vi } from "vitest";

/** Just enough of Mongo for the Pass: filters, atomic updates, unique rows, and a write that can be made to fail. */
const db = vi.hoisted(() => {
  type Row = Record<string, any>;
  const tables = new Map<string, Row[]>();
  const failing = new Map<string, number>();
  const table = (name: string) => tables.get(name) ?? tables.set(name, []).get(name)!;
  const read = (row: Row, path: string) => (path === "badges.id" ? (row.badges ?? []).map((b: Row) => b.id) : path === "done.0" ? row.done?.[0] : row[path]);
  const same = (value: any, wanted: any) => (Array.isArray(value) ? value.includes(wanted) : value === wanted);
  const tests: Record<string, (value: any, wanted: any) => boolean> = {
    $ne: (v, w) => !same(v, w),
    $in: (v, w) => w.includes(v),
    $gt: (v, w) => v > w,
    $gte: (v, w) => v >= w,
    $exists: (v, w) => (v !== undefined) === w
  };
  const matches = (row: Row, filter: Row) =>
    Object.entries(filter).every(([path, wanted]) =>
      wanted && typeof wanted === "object" ? Object.entries(wanted).every(([op, w]) => tests[op](read(row, path), w)) : same(read(row, path), wanted)
    );
  const apply = (row: Row, update: Row) => {
    for (const [k, v] of Object.entries(update.$inc ?? {})) row[k] = (row[k] ?? 0) + (v as number);
    for (const [k, v] of Object.entries(update.$addToSet ?? {})) if (!(row[k] ??= []).includes(v)) row[k].push(v);
    for (const [k, v] of Object.entries(update.$push ?? {})) (row[k] ??= []).push(v);
    for (const [k, v] of Object.entries(update.$pull ?? {})) row[k] = (row[k] ?? []).filter((x: any) => x !== v);
    Object.assign(row, update.$set ?? {});
  };
  const write = async (name: string, filter: Row, update: Row, upsert?: boolean): Promise<Row | null> => {
    const left = failing.get(name) ?? 0;
    if (left > 0) {
      failing.set(name, left - 1);
      throw new Error(`${name} is down`);
    }
    let row = table(name).find((r) => matches(r, filter));
    if (!row) {
      if (!upsert) return null;
      row = { ...Object.fromEntries(Object.entries(filter).filter(([, v]) => typeof v !== "object")), ...(update.$setOnInsert ?? {}) };
      table(name).push(row);
    }
    apply(row, update);
    return structuredClone(row);
  };
  const query = (get: () => any) => {
    const q: any = { lean: () => q, sort: () => q, limit: () => q, exec: async () => get(), toArray: async () => get() };
    return q;
  };
  const rows = (name: string, filter: Row) => table(name).filter((r) => matches(r, filter));
  const model = (name: string) => ({
    find: (filter: Row) => query(() => structuredClone(rows(name, filter))),
    findOne: (filter: Row) => query(() => structuredClone(rows(name, filter)[0] ?? null)),
    countDocuments: (filter: Row) => query(() => rows(name, filter).length),
    updateOne: (filter: Row, update: Row, o?: Row) => ({
      exec: async () => {
        const done = await write(name, filter, update, o?.upsert);
        return { modifiedCount: done ? 1 : 0, matchedCount: done ? 1 : 0 };
      }
    }),
    findOneAndUpdate: (filter: Row, update: Row, o?: Row) => {
      const q: any = { lean: () => q, exec: () => write(name, filter, update, o?.upsert) };
      return q;
    }
  });
  /** The driver's shape (promises, no `exec`), for the shared reads. */
  const collection = (name: string) => ({
    find: (filter: Row) => query(() => structuredClone(rows(name, filter))),
    findOne: async (filter: Row) => structuredClone(rows(name, filter)[0] ?? null),
    countDocuments: async (filter: Row) => rows(name, filter).length,
    updateOne: async (filter: Row, update: Row) => ({ modifiedCount: (await write(name, filter, update)) ? 1 : 0, matchedCount: 0 })
  });
  return { tables, table, failing, model, collection, paid: [] as Array<{ userId: string; xp: number }>, refuse: { next: 0 } };
});

vi.mock("../../../../modules/rewards/models", () => ({
  RewardProgress: db.model("rewardprogress"),
  RewardWeek: db.model("rewardweeks"),
  RewardAccount: db.model("rewardaccounts")
}));
vi.mock("../../../../services/levels/awards", () => ({ rewardDb: db.collection }));
vi.mock("../../../../services/levels/store", () => ({
  writeProfile: async (w: any) => {
    if (db.refuse.next-- > 0) return null;
    const { award } = w.update({ xp: 0 });
    db.paid.push({ userId: w.userId, xp: award.gained });
    return award;
  }
}));

import { grantBadges, recordMinute, recordRequest, weekTop } from "../../../../modules/rewards/services/progress";
import { readFacts, serversWithOwnListeners } from "../../../../shared/rewardsRead";
import { type Task, tasksFor } from "../../../../shared/rewards";

const MIN = 60_000;
const DAY = 86_400_000;
/** A Tuesday with no event on. */
const AT = Date.UTC(2027, 0, 12, 10);
const ENCORE = Date.UTC(2026, 11, 30, 13);

const listen = (userIds: string[], at: number, guildId = "g1") =>
  recordMinute({ guildId, channelId: "v", at, artist: "Muse", userIds }, () => "name");
const xpOf = (userId: string) => db.paid.filter((p) => p.userId === userId).reduce((n, p) => n + p.xp, 0);
const task = (period: "daily" | "weekly", metric: string, at: number) => tasksFor(period, at).find((t) => t.metric === metric) as Task;
const account = (userId: string) => db.table("rewardaccounts").find((r) => r.userId === userId);

beforeEach(() => {
  db.tables.clear();
  db.failing.clear();
  db.paid.length = 0;
  db.refuse.next = 0;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("a task", () => {
  const daily = task("daily", "listen", AT);

  it("is paid once, however long they go on listening", async () => {
    for (let i = 0; i < daily.target + 20; i++) await listen(["a"], AT + i * MIN);
    expect(xpOf("a")).toBe(daily.xp);
  });

  it("is paid once when two bots finish it at the same moment", async () => {
    for (let i = 0; i < daily.target - 1; i++) await listen(["a"], AT + i * MIN);
    await Promise.all([listen(["a"], AT + 40 * MIN), listen(["a"], AT + 41 * MIN)]);
    expect(xpOf("a")).toBe(daily.xp);
  });

  it("is tried again on the next minute when its XP could not be stored", async () => {
    for (let i = 0; i < daily.target - 1; i++) await listen(["a"], AT + i * MIN);
    db.refuse.next = 1;
    await listen(["a"], AT + 40 * MIN);
    expect(xpOf("a")).toBe(0);
    await listen(["a"], AT + 41 * MIN);
    expect(xpOf("a")).toBe(daily.xp);
  });

  it("is not paid again when a later write fails", async () => {
    for (let i = 0; i < daily.target - 1; i++) await listen(["a"], AT + i * MIN);
    db.failing.set("rewardaccounts", 1);
    for (let i = 40; i < 50; i++) await listen(["a"], AT + i * MIN);
    expect(xpOf("a")).toBe(daily.xp);
  });
});

describe("the ranking", () => {
  it("stops counting minutes at four hours a day: leaving it on all night wins nothing", async () => {
    // Past the week's and the day's listening tasks, only minutes are left to add.
    for (let i = 0; i < 300; i++) await listen(["afk"], AT + i * MIN);
    const tasks = db.paid.reduce((n, p) => n + p.xp, 0);
    expect(await weekTop("g1", 10, AT)).toEqual([{ userId: "afk", value: 240 + tasks }]);
  });

  it("gives nothing for asking for songs beyond the tasks", async () => {
    for (let i = 0; i < 40; i++) await recordRequest({ userId: "a", username: "a", guildId: "g1" }, AT + i * MIN);
    const possible = [...tasksFor("daily", AT), ...tasksFor("weekly", AT)].filter((t) => t.metric === "request").reduce((n, t) => n + t.xp, 0);
    expect((await weekTop("g1", 10, AT))[0]?.value ?? 0).toBe(possible);
  });
});

describe("podiums", () => {
  const week = (points: Record<string, number>, key: string) => {
    for (const [userId, n] of Object.entries(points)) db.table("rewardweeks").push({ userId, guildId: "g1", week: key, points: n });
  };

  it("are counted once, also for someone who comes back weeks later", async () => {
    week({ a: 200, b: 100, c: 90, d: 80 }, "w2027-W01");
    expect(await grantBadges("a", AT + 7 * DAY)).toContain("podium");
    await grantBadges("a", AT + 7 * DAY);
    await grantBadges("a", AT + 14 * DAY);
    expect(account("a")!.podiums).toBe(1);
    expect(await grantBadges("d", AT + 7 * DAY)).not.toContain("podium");
  });

  it("need three people who really listened", async () => {
    week({ a: 200, b: 59, c: 59 }, "w2027-W01");
    expect(await grantBadges("a", AT)).not.toContain("podium");
  });
});

describe("the Encore badge", () => {
  it("survives a lost write", async () => {
    for (let i = 0; i < 59; i++) await listen(["a"], ENCORE + i * MIN);
    db.failing.set("rewardaccounts", 1);
    for (let i = 59; i < 70; i++) await listen(["a"], ENCORE + i * MIN);
    expect(account("a")!.encore ?? 0).toBe(0);
    expect(account("a")!.badges.map((b: any) => b.id)).toContain("encore");
  });
});

describe("servers brought", () => {
  const bring = (guildId: string) => db.table("guildacquisitions").push({ guildId, ref: "u-me", firstPlayAt: new Date(), memberCount: 50 });
  const heard = (guildId: string, userId: string, minutes: number) => db.table("listenerguildxp").push({ guildId, userId, minutes });
  const referrals = async () => (await readFacts(db.collection as any, "me", null)).referrals;

  it("count only where two other people have listened", async () => {
    bring("mine-with-bots");
    heard("mine-with-bots", "me", 500);
    bring("one-friend");
    heard("one-friend", "me", 60);
    heard("one-friend", "x", 60);
    bring("a-peek");
    heard("a-peek", "x", 2);
    heard("a-peek", "y", 1);
    expect(await referrals()).toBe(0);
    bring("real");
    heard("real", "x", 10);
    heard("real", "y", 45);
    expect(await referrals()).toBe(1);
  });

  it("two spare accounts make one server count, not five", async () => {
    for (const g of ["g1", "g2", "g3", "g4", "g5"]) {
      bring(g);
      heard(g, "spare1", 10);
      heard(g, "spare2", 10);
    }
    expect(await referrals()).toBe(1);
  });

  it("a friend who is in several of the servers does not cost one of them its place", async () => {
    bring("g1");
    for (const who of ["friend", "b", "c"]) heard("g1", who, 20);
    bring("g2");
    for (const who of ["friend", "d"]) heard("g2", who, 20);
    expect(await referrals()).toBe(2);
  });

  it("the order they were brought in does not change the count", () => {
    const servers = [["a", "b"], ["a", "c"], ["b", "d"]];
    expect(serversWithOwnListeners(servers)).toBe(2);
    expect(serversWithOwnListeners([...servers].reverse())).toBe(2);
  });
});
