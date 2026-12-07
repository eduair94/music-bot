import { describe, expect, it } from "vitest";
import { backfillFeatureUse, featureUseFromCommands, FEATURE_BACKFILL_KEY } from "../../services/tips/backfill";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY);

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
    async set(key: string, value: string, _ex: "EX", _s: number, _nx: "NX") {
      if (strings.has(key)) return null;
      strings.set(key, value);
      return "OK";
    }
  };
}

describe("featureUseFromCommands", () => {
  it("keeps the latest use per server and feature, by the same mapping live commands use", () => {
    const found = featureUseFromCommands([
      { guildId: "g1", command: "lyrics", ts: at(5) },
      { guildId: "g1", command: "lyrics", ts: at(2) },
      { guildId: "g1", command: "ai", subcommand: "radio", ts: at(3) },
      { guildId: "g1", command: "ai", subcommand: "playlist", ts: at(1) },
      { guildId: "g1", command: "guess", subcommand: "stop", ts: at(1) },
      { guildId: "g2", command: "guess", subcommand: "start", ts: at(4) },
      { guildId: "g2", command: "play", ts: at(1) }
    ]);
    expect(found).toEqual(
      new Map([
        ["g1", { lyrics: NOW - 2 * DAY, radio: NOW - 3 * DAY }],
        ["g2", { guess: NOW - 4 * DAY }]
      ])
    );
  });
});

describe("backfillFeatureUse", () => {
  it("fills missing or older fields once, never overwriting newer live data", async () => {
    const redis = fakeRedis();
    redis.hashes.set("features:g1", { lyrics: String(NOW - DAY) });
    redis.hashes.set("features:g2", { guess: String(NOW - 10 * DAY) });
    const loadRows = async () => [
      { guildId: "g1", command: "lyrics", ts: at(2) },
      { guildId: "g1", command: "radio", ts: at(3) },
      { guildId: "g2", command: "guess", ts: at(4) }
    ];
    const written = await backfillFeatureUse({ redis, loadRows, now: NOW });
    expect(written).toBe(2);
    expect(redis.hashes.get("features:g1")).toEqual({ lyrics: String(NOW - DAY), radio: String(NOW - 3 * DAY) });
    expect(redis.hashes.get("features:g2")).toEqual({ guess: String(NOW - 4 * DAY) });
    expect(redis.strings.has(FEATURE_BACKFILL_KEY)).toBe(true);

    redis.hashes.clear();
    expect(await backfillFeatureUse({ redis, loadRows, now: NOW })).toBe(0);
    expect(redis.hashes.size).toBe(0);
  });

  it("asks for 30 days of successful, unrefused commands", async () => {
    const redis = fakeRedis();
    let since: Date | undefined;
    await backfillFeatureUse({
      redis,
      loadRows: async (from) => {
        since = from;
        return [];
      },
      now: NOW
    });
    expect(since).toEqual(new Date(NOW - 30 * DAY));
  });
});
