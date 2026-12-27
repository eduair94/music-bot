import { MessageType } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** In-memory rows with the few Mongo semantics crew.ts and arrivals.ts lean on. */
const db = vi.hoisted(() => {
  const crew = new Map<string, Record<string, any>>();
  const profiles = new Map<string, Record<string, any>>();
  const passes: Array<{ userId: string; hours: number }> = [];
  const state = { passFails: false, xpFails: false };
  const matches = (row: Record<string, any>, q: Record<string, any>) =>
    Object.entries(q).every(([k, v]) => (v && typeof v === "object" && "$ne" in v ? row[k] !== v.$ne : v && typeof v === "object" && "$lt" in v ? row[k] < v.$lt : (row[k] ?? null) === v));
  return {
    crew,
    profiles,
    passes,
    state,
    CrewMember: {
      findOne: (q: any) => ({
        lean: async () => crew.get(q.userId) ?? null,
        sort: () => ({ lean: async () => [...crew.values()].sort((a, b) => b.number - a.number)[0] ?? null })
      }),
      create: async (doc: any) => {
        if ([...crew.values()].some((r) => r.number === doc.number)) throw Object.assign(new Error("dup"), { code: 11000 });
        crew.set(doc.userId, { giftsAt: null, arrivalId: null, leftAt: null, ...doc });
      },
      updateOne: async (q: any, u: any) => {
        const row = crew.get(q.userId);
        if (!row || !matches(row, q)) return { modifiedCount: 0 };
        Object.assign(row, u.$set);
        return { modifiedCount: 1 };
      },
      find: (q: any) => ({ sort: () => ({ limit: () => ({ lean: async () => [...crew.values()].filter((r) => matches(r, q)) }) }) })
    },
    ListenerProfile: {
      updateOne: async (q: any, u: any) => {
        profiles.set(q.userId, { ...(profiles.get(q.userId) ?? { xp: 0 }), ...u.$set });
      }
    }
  };
});

vi.mock("../../models/CrewMember", () => ({ CrewMember: db.CrewMember }));
vi.mock("../../models/ListenerProfile", () => ({ ListenerProfile: db.ListenerProfile }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => true, isConnected: () => true }) } }));
vi.mock("../../services/votes", () => ({
  grantJoinPass: async (userId: string, hours: number) => {
    if (db.state.passFails) throw new Error("mongo down");
    if (!db.passes.some((p) => p.userId === userId)) db.passes.push({ userId, hours });
  }
}));
vi.mock("../../services/levels/store", () => ({
  readProfile: async (id: string) => db.profiles.get(id) ?? null,
  writeProfile: async (w: any) => {
    if (db.state.xpFails) return null;
    const row = db.profiles.get(w.userId) ?? { xp: 0 };
    const { stats, award } = w.update({ xp: row.xp });
    db.profiles.set(w.userId, { ...row, xp: stats.xp });
    return award;
  }
}));
vi.mock("../../services/levels/view", () => ({ fetchAvatar: async () => null, buildListenerCard: async () => ({ png: Buffer.from("") }) }));
vi.mock("../../services/hq/cards", () => ({ renderArrivalCard: async () => Buffer.from("png") }));

import { welcomeArrivals } from "../../services/hq/arrivals";
import { checkCrew, checkPending, enroll, isCrew, setCrewContext } from "../../services/hq/crew";

const members = new Map<string, any>();
const held = new Map<string, Set<string>>();
const role = (name: string) => ({ id: name, name });

function member(id: string) {
  const names = new Set<string>();
  held.set(id, names);
  const m = {
    id,
    displayName: `Name ${id}`,
    joinedAt: new Date("2020-01-01T10:00:00Z"),
    pending: false,
    user: { id, username: `user${id}`, bot: false },
    roles: {
      cache: { map: (f: (r: any) => string) => [...names].map((n) => f({ name: n })) },
      add: async (r: any) => void names.add(r.name),
      remove: async (r: any) => void names.delete(r.name)
    }
  };
  members.set(id, m);
  return m as any;
}

let lines: any[] = [];
const sent: any[] = [];
const posted: any[] = [];
const arrivals: any = {
  id: "arrivals",
  guildId: "g",
  // Newest first, a page at a time, as Discord does; `posted` are the cards, newer than every line.
  messages: {
    fetch: async ({ limit, before }: { limit: number; before?: string }) => {
      const all = [...posted, ...[...lines].reverse()];
      const from = before ? all.findIndex((m) => m.id === before) + 1 : 0;
      return new Map(all.slice(from, from + limit).map((m) => [m.id, m]));
    }
  },
  send: async (payload: any) => {
    sent.push(payload);
    posted.unshift({ id: `card${sent.length}`, type: MessageType.Default, author: { id: "bot", bot: true } });
  }
};
const guild: any = {
  systemChannelId: "arrivals",
  members: {
    fetch: async ({ user }: { user: string }) => {
      const found = members.get(user);
      if (!found) throw Object.assign(new Error("Unknown Member"), { code: 10007 });
      return found;
    }
  }
};
const hq: any = { client: {}, guild: () => guild, channel: (name: string) => (name === "arrivals" ? arrivals : null), role };

function line(id: string, userId: string, deletes = true) {
  const l = {
    id,
    type: MessageType.UserJoin,
    author: { id: userId, bot: false },
    delete: async () => {
      if (!deletes) throw new Error("Missing Permissions");
      lines = lines.filter((x) => x.id !== id);
    }
  };
  lines.push(l);
  return l;
}

beforeEach(() => {
  for (const map of [db.crew, db.profiles, members, held]) map.clear();
  db.passes.length = 0;
  db.state.passFails = false;
  db.state.xpFails = false;
  sent.length = 0;
  posted.length = 0;
  lines = [];
  guild.systemChannelId = "arrivals";
  setCrewContext(hq);
});

describe("joining the crew", () => {
  it("numbers people in order and gives the gifts once, also after leaving and coming back", async () => {
    const first = member("1");
    expect(await enroll(first)).toEqual({ number: 1, gifts: true });
    expect(await enroll(member("2"))).toEqual({ number: 2, gifts: true });
    first.joinedAt = new Date(Date.now() + 60_000);
    expect(await enroll(first)).toEqual({ number: 1, gifts: false });
    expect(db.passes).toEqual([{ userId: "1", hours: 24 }, { userId: "2", hours: 24 }]);
    expect(db.profiles.get("1")).toMatchObject({ xp: 60, crewSince: first.joinedAt });
    expect([...held.get("1")!]).toEqual(["Crew"]);
  });

  it("keeps numbering after a row was deleted by hand", async () => {
    for (const id of ["1", "2", "3"]) await enroll(member(id));
    db.crew.delete("2");
    expect((await enroll(member("4"))).number).toBe(4);
  });

  it("offers the gifts again when they could not be stored", async () => {
    const m = member("1");
    db.state.passFails = true;
    await expect(enroll(m)).rejects.toThrow("mongo down");
    expect(db.crew.get("1")?.giftsAt).toBeNull();
    expect(db.profiles.get("1")?.xp).toBe(0);
    db.state.passFails = false;
    db.state.xpFails = true;
    await expect(enroll(m)).rejects.toThrow("XP");
    db.state.xpFails = false;
    expect((await enroll(m)).gifts).toBe(true);
    expect(db.profiles.get("1")?.xp).toBe(60);
    expect(db.passes).toHaveLength(1);
  });

  it("gives two people arriving at once different numbers", async () => {
    const [a, b] = await Promise.all([enroll(member("1")), enroll(member("2"))]);
    expect([a.number, b.number].sort()).toEqual([1, 2]);
  });

  it("waits for the rules to be accepted before giving a role", async () => {
    const m = member("1");
    m.pending = true;
    await enroll(m);
    await checkPending();
    expect([...held.get("1")!]).toEqual([]);
    m.pending = false;
    await checkPending();
    expect([...held.get("1")!]).toEqual(["Crew"]);
    expect(db.crew.get("1")?.pending).toBe(false);
  });

  it("notices a member who opens their card, and nobody else", async () => {
    const user = member("1").user;
    expect(await isCrew(user)).toBe(true);
    expect(db.profiles.get("1")?.crewSince).toBeTruthy();
    expect(await isCrew({ id: "9", username: "outsider" } as any)).toBe(false);
    expect(db.crew.has("9")).toBe(false);
  });

  it("ends for those who left and stays when Discord does not answer", async () => {
    await enroll(member("1"));
    await enroll(member("2"));
    members.delete("1");
    const later = Date.now() + 7 * 3_600_000;
    const fetch = guild.members.fetch;
    guild.members.fetch = async (q: any) => {
      if (q.user === "2") throw Object.assign(new Error("Service Unavailable"), { status: 503 });
      return fetch(q);
    };
    await checkCrew(later);
    guild.members.fetch = fetch;
    expect(db.profiles.get("1")?.crewSince).toBeNull();
    expect(db.crew.get("1")?.leftAt).toBeTruthy();
    expect(db.profiles.get("2")?.crewSince).toBeTruthy();
  });

  it("follows the listening level with a role", async () => {
    const m = member("1");
    await enroll(m);
    db.profiles.get("1")!.xp = 400;
    await enroll(m);
    expect([...held.get("1")!]).toEqual(["Crew", "Front Row"]);
  });
});

describe("arrivals", () => {
  it("answers each join line with a ticket and removes the line", async () => {
    member("1");
    line("a", "1");
    await welcomeArrivals(hq);
    expect(sent).toHaveLength(1);
    expect(sent[0].content).toContain("crew member #1");
    expect(sent[0].content).toContain("60 XP");
    expect(sent[0].allowedMentions).toEqual({ users: ["1"] });
    expect(lines).toEqual([]);
  });

  it("does not repeat a ticket when the line could not be removed", async () => {
    member("1");
    line("a", "1", false);
    await welcomeArrivals(hq);
    await welcomeArrivals(hq);
    expect(sent).toHaveLength(1);
  });

  it("reaches the first of a rush larger than one page, oldest first", async () => {
    for (let i = 1; i <= 60; i++) {
      member(String(i));
      line(`l${i}`, String(i));
    }
    await welcomeArrivals(hq);
    expect(sent).toHaveLength(5);
    expect(sent[0].allowedMentions).toEqual({ users: ["1"] });
    for (let round = 0; round < 11; round++) await welcomeArrivals(hq);
    expect(lines).toEqual([]);
    expect(new Set(sent.map((s) => s.allowedMentions.users[0])).size).toBe(60);
  });

  it("does not promise the gifts twice to someone who comes back", async () => {
    member("1");
    line("a", "1");
    await welcomeArrivals(hq);
    members.get("1").joinedAt = new Date(Date.now() + 60_000);
    line("b", "1");
    await welcomeArrivals(hq);
    expect(sent).toHaveLength(2);
    expect(sent[1].content).not.toContain("60 XP");
  });

  it("still tells about the gifts when the first post failed", async () => {
    member("1");
    line("a", "1");
    const send = arrivals.send;
    arrivals.send = async () => {
      throw new Error("Service Unavailable");
    };
    await welcomeArrivals(hq);
    arrivals.send = send;
    await welcomeArrivals(hq);
    expect(sent).toHaveLength(1);
    expect(sent[0].content).toContain("60 XP");
  });

  it("welcomes nobody who already left, and only works in the system channel", async () => {
    line("a", "gone");
    await welcomeArrivals(hq);
    expect(sent).toEqual([]);
    expect(lines).toEqual([]);
    guild.systemChannelId = "general";
    member("1");
    line("b", "1");
    await welcomeArrivals(hq);
    expect(sent).toEqual([]);
    expect(lines).toHaveLength(1);
  });
});
