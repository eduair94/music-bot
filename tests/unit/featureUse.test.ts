import { describe, expect, it } from "vitest";
import type { BotEvent } from "../../shared/types";
import { featureForCommand, featureForComponent, noteFeatureUse, readFeatureUse } from "../../services/tips/featureUse";

/** In-memory stand-in for the few Redis calls feature tracking makes. */
function fakeRedis() {
  const hashes = new Map<string, Record<string, string>>();
  const strings = new Map<string, string>();
  return {
    hashes,
    strings,
    async hset(key: string, field: string, value: string | number) {
      hashes.set(key, { ...(hashes.get(key) ?? {}), [field]: String(value) });
      return 1;
    },
    async hgetall(key: string) {
      return hashes.get(key) ?? {};
    },
    async getdel(key: string) {
      const v = strings.get(key) ?? null;
      strings.delete(key);
      return v;
    }
  };
}

const guild = { id: "g1", name: "Test Server", memberCount: 12 };
const NOW = Date.parse("2026-12-06T12:00:00Z");

describe("feature mapping", () => {
  it("maps commands to the feature they teach", () => {
    expect(featureForCommand("lyrics")).toBe("lyrics");
    expect(featureForCommand("radio")).toBe("radio");
    expect(featureForCommand("guess")).toBe("guess");
    expect(featureForCommand("party", "vote")).toBe("party");
    expect(featureForCommand("party", "mode")).toBe("party");
    expect(featureForCommand("play")).toBeNull();
    expect(featureForCommand("help")).toBeNull();
  });

  it("maps /ai radio to radio and leaves /ai playlist alone", () => {
    expect(featureForCommand("ai", "radio")).toBe("radio");
    expect(featureForCommand("ai", "playlist")).toBeNull();
    expect(featureForCommand("ai")).toBeNull();
  });

  it("does not count stopping a game as using guess", () => {
    expect(featureForCommand("guess", "start")).toBe("guess");
    expect(featureForCommand("guess", "stop")).toBeNull();
  });

  it("maps buttons to the feature they use", () => {
    expect(featureForComponent("player:skip")).toBe("panel");
    expect(featureForComponent("player:pause")).toBe("panel");
    expect(featureForComponent("player:lyrics")).toBe("lyrics");
    expect(featureForComponent("lyrics:stop")).toBe("lyrics");
    expect(featureForComponent("guess:answer:2")).toBe("guess");
    expect(featureForComponent("party:open")).toBe("party");
    expect(featureForComponent("party:r1:0")).toBe("party");
    expect(featureForComponent("help:open")).toBeNull();
    expect(featureForComponent("queue:next")).toBeNull();
  });
});

describe("noteFeatureUse", () => {
  it("stores when the feature was last used", async () => {
    const redis = fakeRedis();
    const events: BotEvent[] = [];
    await noteFeatureUse(guild, "lyrics", NOW, { redis, record: (e) => events.push(e) });
    expect(redis.hashes.get("features:g1")).toEqual({ lyrics: String(NOW) });
    expect(events).toEqual([]);
    expect(await readFeatureUse("g1", { redis })).toEqual({ lyrics: NOW });
  });

  it("records tip_followed only when a tip for it was pending, once", async () => {
    const redis = fakeRedis();
    redis.strings.set("tips:pending:g1:lyrics", String(NOW - 1000));
    const events: BotEvent[] = [];
    const deps = { redis, record: (e: BotEvent) => events.push(e) };
    await noteFeatureUse(guild, "lyrics", NOW, deps);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "guild", event: "tip_followed", feature: "lyrics", guildId: "g1" });
    expect((events[0] as any).shownAt).toEqual(new Date(NOW - 1000));
    expect(redis.strings.has("tips:pending:g1:lyrics")).toBe(false);
    await noteFeatureUse(guild, "lyrics", NOW + 1, deps);
    expect(events).toHaveLength(1);
  });

  it("never throws when Redis fails", async () => {
    const broken = {
      hset: async () => {
        throw new Error("down");
      },
      hgetall: async () => {
        throw new Error("down");
      },
      getdel: async () => {
        throw new Error("down");
      }
    };
    await expect(noteFeatureUse(guild, "radio", NOW, { redis: broken, record: () => undefined })).resolves.toBeUndefined();
    await expect(readFeatureUse("g1", { redis: broken })).resolves.toEqual({});
  });

  it("ignores junk values in the hash", async () => {
    const redis = fakeRedis();
    redis.hashes.set("features:g1", { lyrics: "abc", radio: String(NOW), bogus: "1" });
    expect(await readFeatureUse("g1", { redis })).toEqual({ radio: NOW });
  });
});

describe("featureForComponent: start-a-game buttons", () => {
  it("counts the panel and Play again buttons as guess use", () => {
    expect(featureForComponent("guessplay:panel")).toBe("guess");
    expect(featureForComponent("guessplay:again:80s:7")).toBe("guess");
  });
});

describe("featureForCommand: guess leaderboard", () => {
  it("does not count viewing the ranking as playing", () => {
    expect(featureForCommand("guess", "leaderboard")).toBeNull();
    expect(featureForCommand("guess", "start")).toBe("guess");
  });
});
