import { describe, expect, it } from "vitest";
import { memberActiveDays, memberArtists, minuteUpdate, summarizeDays, windowDays } from "../../../../modules/community/services/listeningLogic";

const A = "111111111111111111";
const B = "222222222222222222";
const CH = "333333333333333333";
const AT = Date.UTC(2026, 11, 17, 21, 30, 5);

describe("minuteUpdate", () => {
  it("adds one minute per listener to the day, hour, channel, members and their artist", () => {
    const write = minuteUpdate({ guildId: "g1", channelId: CH, at: AT, artist: "Daft Punk", userIds: [A, B] });
    expect(write?.filter).toEqual({ guildId: "g1", day: "2026-12-17" });
    expect(write?.update.$inc).toEqual({
      minutes: 2,
      "hours.21": 2,
      [`channels.${CH}`]: 2,
      [`users.${A}`]: 1,
      [`users.${B}`]: 1,
      [`taste.${A}.daft punk`]: 1,
      [`taste.${B}.daft punk`]: 1
    });
    expect(write?.update.$set).toEqual({ "names.daft punk": "Daft Punk" });
    expect(write?.update.$setOnInsert.date.toISOString()).toBe("2026-12-17T00:00:00.000Z");
  });

  it("stores no artist for guess-game minutes, and no channel it does not know", () => {
    const write = minuteUpdate({ guildId: "g1", channelId: null, at: AT, artist: null, userIds: [A] });
    expect(write?.update.$inc).toEqual({ minutes: 1, "hours.21": 1, [`users.${A}`]: 1 });
    expect(write?.update.$set).toBeUndefined();
  });

  it("never turns anything but a Discord id into a field name", () => {
    expect(minuteUpdate({ guildId: "g1", channelId: "$x", at: AT, artist: "x", userIds: ["a.b", "$where"] })).toBeNull();
    const write = minuteUpdate({ guildId: "g1", channelId: "x.y", at: AT, artist: null, userIds: [A, A] });
    expect(Object.keys(write!.update.$inc)).toEqual(["minutes", "hours.21", `users.${A}`]);
    expect(write!.update.$inc.minutes).toBe(1);
  });
});

describe("windowDays", () => {
  it("covers 30 UTC days ending today", () => {
    const days = windowDays(AT);
    expect(days).toHaveLength(30);
    expect(days[29]).toBe("2026-12-17");
    expect(days[0]).toBe("2026-11-18");
  });
});

describe("summarizeDays", () => {
  const days = [
    { day: "2026-12-15", minutes: 30, hours: { "20": 20, "21": 10 }, channels: { [CH]: 30 }, users: { [A]: 20, [B]: 10 } },
    { day: "2026-12-16", minutes: 0 },
    { day: "2026-12-17", minutes: 50, hours: { "21": 50 }, channels: { [CH]: 40, "444444444444444444": 10 }, users: { [A]: 50 } }
  ];

  it("totals the window and ranks listeners, channels, the busiest day and hour", () => {
    const s = summarizeDays(days);
    expect(s.minutes).toBe(80);
    expect(s.listeners).toBe(2);
    expect(s.activeDays).toBe(2);
    expect(s.topListeners).toEqual([
      { userId: A, minutes: 70 },
      { userId: B, minutes: 10 }
    ]);
    expect(s.topChannels[0]).toEqual({ channelId: CH, minutes: 70 });
    expect(s.busiestDay).toEqual({ day: "2026-12-17", minutes: 50 });
    expect(s.busiestHour).toEqual({ hour: 21, minutes: 60 });
  });

  it("is empty for a quiet server", () => {
    expect(summarizeDays([])).toMatchObject({ minutes: 0, listeners: 0, activeDays: 0, busiestDay: null, busiestHour: null, topListeners: [] });
  });
});

describe("a member's taste in the window", () => {
  const days = [
    { day: "2026-12-16", users: { [A]: 5 }, taste: { [A]: { muse: 3, "daft punk": 2 } }, names: { muse: "muse", "daft punk": "Daft Punk" } },
    { day: "2026-12-17", users: { [A]: 4, [B]: 1 }, taste: { [A]: { muse: 4 }, [B]: { muse: 1 } }, names: { muse: "Muse" } }
  ];

  it("adds up minutes per artist with the newest spelling of each name", () => {
    expect(memberArtists(days, A)).toEqual([
      { key: "muse", name: "Muse", minutes: 7 },
      { key: "daft punk", name: "Daft Punk", minutes: 2 }
    ]);
    expect(memberArtists(days, "999999999999999999")).toEqual([]);
  });

  it("counts the days they listened on", () => {
    expect(memberActiveDays(days, A)).toBe(2);
    expect(memberActiveDays(days, B)).toBe(1);
  });
});
