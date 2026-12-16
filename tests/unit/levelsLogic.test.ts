import { describe, expect, it } from "vitest";
import {
  addArtistMinutes,
  applyListenMinute,
  applyRequest,
  artistKey,
  awardListening,
  awardRequest,
  emptyXpState,
  genreMinutes,
  leadArtist,
  levelForXp,
  levelProgress,
  LISTEN_XP_DAILY_CAP,
  liveStreak,
  MAX_ARTISTS,
  MAX_LEVEL,
  nextTier,
  panelGenre,
  previousDay,
  REQUEST_XP_DAILY_CAP,
  tierForLevel,
  totalXpForLevel,
  xpToNext,
  type ProfileStats
} from "../../services/levels/logic";

const DAY = "2026-12-16";
const stats = (over: Partial<ProfileStats> = {}): ProfileStats => ({
  ...emptyXpState(DAY),
  minutes: 0,
  songs: 0,
  requests: 0,
  artists: [],
  ...over
});

describe("level curve", () => {
  it("costs 60 XP for level 2 and 20 more per level after", () => {
    expect(xpToNext(1)).toBe(60);
    expect(xpToNext(2)).toBe(80);
    expect(totalXpForLevel(1)).toBe(0);
    expect(totalXpForLevel(2)).toBe(60);
    expect(totalXpForLevel(3)).toBe(140);
  });

  it("matches the design's milestones: level 10 after 21 hours of listening", () => {
    expect(totalXpForLevel(10)).toBe(1260);
    expect(levelForXp(1259)).toBe(9);
    expect(levelForXp(1260)).toBe(10);
  });

  it("is the inverse of totalXpForLevel at every boundary", () => {
    for (let level = 1; level <= MAX_LEVEL; level++) {
      expect(levelForXp(totalXpForLevel(level))).toBe(level);
      if (level > 1) expect(levelForXp(totalXpForLevel(level) - 1)).toBe(level - 1);
    }
  });

  it("reports progress inside a level and stops at the max", () => {
    expect(levelProgress(70)).toEqual({ level: 2, into: 10, needed: 80, ratio: 10 / 80 });
    expect(levelProgress(-5).level).toBe(1);
    const top = levelProgress(totalXpForLevel(MAX_LEVEL) + 10_000);
    expect(top).toMatchObject({ level: MAX_LEVEL, needed: 0, ratio: 1 });
  });
});

describe("tiers", () => {
  it("starts each tier at its first level", () => {
    expect(tierForLevel(1).id).toBe("ticket");
    expect(tierForLevel(4).id).toBe("ticket");
    expect(tierForLevel(5).id).toBe("frontrow");
    expect(tierForLevel(10).id).toBe("backstage");
    expect(tierForLevel(49).id).toBe("mainstage");
    expect(tierForLevel(99).id).toBe("headliner");
  });

  it("names the next tier, none after Headliner", () => {
    expect(nextTier(7)?.id).toBe("backstage");
    expect(nextTier(50)).toBeNull();
  });
});

describe("listening XP", () => {
  it("pays a minute and starts a streak with its bonus on the first listen of the day", () => {
    const a = awardListening(emptyXpState(DAY), 1, DAY);
    expect(a.state.streak).toBe(1);
    expect(a.streakBonus).toBe(10);
    expect(a.gained).toBe(11);
    const b = awardListening(a.state, 1, DAY);
    expect(b.streakBonus).toBe(0);
    expect(b.gained).toBe(1);
  });

  it("continues the streak from yesterday and caps its bonus at 7 days", () => {
    let state = { ...emptyXpState(previousDay(DAY)), streak: 9, bestStreak: 9, lastListenDay: previousDay(DAY) };
    const a = awardListening(state, 1, DAY);
    expect(a.state.streak).toBe(10);
    expect(a.state.bestStreak).toBe(10);
    expect(a.streakBonus).toBe(70);
    state = { ...a.state };
    expect(state.day).toBe(DAY);
  });

  it("restarts a streak after a missed day", () => {
    const state = { ...emptyXpState("2026-12-10"), streak: 5, bestStreak: 5, lastListenDay: "2026-12-10" };
    const a = awardListening(state, 1, DAY);
    expect(a.state.streak).toBe(1);
    expect(a.state.bestStreak).toBe(5);
  });

  it("stops paying listening minutes at the daily cap and resets the next day", () => {
    let state = { ...emptyXpState(DAY), streak: 1, lastListenDay: DAY, listenXpToday: LISTEN_XP_DAILY_CAP - 1 };
    const a = awardListening(state, 1, DAY);
    expect(a.gained).toBe(1);
    const b = awardListening(a.state, 1, DAY);
    expect(b.gained).toBe(0);
    state = b.state;
    const tomorrow = "2026-12-17";
    const c = awardListening(state, 1, tomorrow);
    expect(c.state.listenXpToday).toBe(1);
    expect(c.gained).toBe(1 + 20);
  });

  it("caps request XP per day", () => {
    let state = { ...emptyXpState(DAY), requestXpToday: REQUEST_XP_DAILY_CAP - 2 };
    const a = awardRequest(state, DAY);
    expect(a.gained).toBe(2);
    state = a.state;
    expect(awardRequest(state, DAY).gained).toBe(0);
  });

  it("reports level-ups", () => {
    const a = awardListening({ ...emptyXpState(DAY), xp: 59, lastListenDay: DAY }, 1, DAY);
    expect([a.levelBefore, a.levelAfter]).toEqual([1, 2]);
  });

  it("shows a lapsed streak as 0", () => {
    expect(liveStreak({ streak: 4, lastListenDay: DAY }, DAY)).toBe(4);
    expect(liveStreak({ streak: 4, lastListenDay: previousDay(DAY) }, DAY)).toBe(4);
    expect(liveStreak({ streak: 4, lastListenDay: "2026-12-01" }, DAY)).toBe(0);
    expect(liveStreak({ streak: 0, lastListenDay: null }, DAY)).toBe(0);
  });
});

describe("profile updates", () => {
  it("counts the minute, the artist and a new song", () => {
    const { stats: s } = applyListenMinute(stats(), { artist: "Daft Punk", newSong: true }, DAY);
    expect(s).toMatchObject({ minutes: 1, songs: 1, xp: 11 });
    expect(s.artists).toEqual([{ key: "daft punk", name: "Daft Punk", minutes: 1 }]);
  });

  it("leaves artists alone for guess-game minutes", () => {
    const { stats: s } = applyListenMinute(stats(), { artist: null, newSong: false }, DAY);
    expect(s.artists).toEqual([]);
    expect(s.songs).toBe(0);
  });

  it("counts requests", () => {
    expect(applyRequest(stats(), DAY).stats.requests).toBe(1);
  });
});

describe("artist names", () => {
  it.each([
    ["Daft Punk - Topic", "Daft Punk"],
    ["DuaLipaVEVO", "DuaLipa"],
    ["Bad Bunny feat. Drake", "Bad Bunny"],
    ["Calvin Harris x Dua Lipa", "Calvin Harris"],
    ["Rosalía, J Balvin", "Rosalía"],
    ["Simon & Garfunkel", "Simon & Garfunkel"],
    ["Tyler, The Creator", "Tyler, The Creator"],
    ["Florence + the Machine", "Florence + the Machine"],
    ["  Arctic   Monkeys  ", "Arctic Monkeys"],
    ["YOASOBI", "YOASOBI"]
  ])("%s -> %s", (author, lead) => {
    expect(leadArtist(author)).toBe(lead);
  });

  it("drops unknown authors", () => {
    expect(leadArtist("")).toBeNull();
    expect(leadArtist(null)).toBeNull();
    expect(leadArtist("Unknown Artist")).toBeNull();
    expect(leadArtist("Various Artists")).toBeNull();
  });

  it("keys names the same however they are written", () => {
    expect(artistKey("AC/DC")).toBe(artistKey("ac dc"));
    expect(artistKey("Beyoncé")).toBe("beyoncé");
  });
});

describe("artist list", () => {
  it("keeps the list sorted by minutes", () => {
    let list = addArtistMinutes([], "A", 1);
    list = addArtistMinutes(list, "B", 3);
    list = addArtistMinutes(list, "a", 5);
    expect(list.map((a) => [a.name, a.minutes])).toEqual([
      ["A", 6],
      ["B", 3]
    ]);
  });

  it("drops the long tail past MAX_ARTISTS", () => {
    let list = Array.from({ length: MAX_ARTISTS }, (_, i) => ({ key: `k${i}`, name: `n${i}`, minutes: 10 }));
    list = addArtistMinutes(list, "newcomer", 1);
    expect(list).toHaveLength(MAX_ARTISTS);
    expect(list.some((a) => a.name === "newcomer")).toBe(false);
  });
});

describe("genre panel", () => {
  const artists = [
    { key: "a", name: "A", minutes: 50 },
    { key: "b", name: "B", minutes: 30 },
    { key: "c", name: "C", minutes: 20 },
    { key: "d", name: "D", minutes: 99 }
  ];
  const genres: Record<string, "rock" | "pop" | null> = { a: "rock", b: "pop", c: "rock", d: null };

  it("sums minutes per genre and skips unknown artists", () => {
    expect(genreMinutes(artists, (k) => genres[k])).toEqual([
      { genre: "rock", minutes: 70 },
      { genre: "pop", minutes: 30 }
    ]);
  });

  it("uses the top genre once it holds 30%, else mixed", () => {
    expect(panelGenre([{ genre: "rock", minutes: 70 }, { genre: "pop", minutes: 30 }])).toBe("rock");
    expect(panelGenre([])).toBe("mixed");
    expect(
      panelGenre([
        { genre: "rock", minutes: 25 },
        { genre: "pop", minutes: 25 },
        { genre: "latin", minutes: 25 },
        { genre: "jazz", minutes: 25 }
      ])
    ).toBe("mixed");
  });
});
