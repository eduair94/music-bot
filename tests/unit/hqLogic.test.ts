import { describe, expect, it } from "vitest";
import {
  ARTIST_MIN_SERVERS,
  cleanPoll,
  dailyDue,
  FALLBACK_POLLS,
  fallbackPoll,
  parseFeed,
  stripLinks,
  tierRoleChanges,
  topArtists,
  videosToPost
} from "../../services/hq/logic";
import { unanswered } from "../../services/hq/daily";
import {
  applyListenMinute,
  awardBonus,
  CREW_LISTEN_XP_DAILY_CAP,
  emptyXpState,
  LISTEN_XP_DAILY_CAP,
  type ProfileStats
} from "../../services/levels/logic";

const FEED = `<?xml version="1.0"?><feed xmlns:yt="x"><title>Bypass</title><published>2026-01-01T00:00:00+00:00</published>
<entry><id>yt:video:aaaaaaaaaaa</id><yt:videoId>aaaaaaaaaaa</yt:videoId><title>New &amp; loud &#39;party&#39;</title><published>2026-12-20T10:00:00+00:00</published></entry>
<entry><yt:videoId>bbbbbbbbbbb</yt:videoId><title>Older</title><published>2026-12-10T10:00:00+00:00</published></entry>
<entry><yt:videoId>bad</yt:videoId><title>Broken</title><published>2026-12-10T10:00:00+00:00</published></entry></feed>`;

describe("videos", () => {
  it("reads id, title and date of each entry and skips broken ones", () => {
    expect(parseFeed(FEED)).toEqual([
      { id: "aaaaaaaaaaa", title: "New & loud 'party'", publishedAt: Date.parse("2026-12-20T10:00:00Z") },
      { id: "bbbbbbbbbbb", title: "Older", publishedAt: Date.parse("2026-12-10T10:00:00Z") }
    ]);
    expect(parseFeed("<html>500</html>")).toEqual([]);
  });

  it("posts what the channel lacks, oldest first, a few at a time", () => {
    const feed = parseFeed(FEED);
    expect(videosToPost(feed, []).map((v) => v.id)).toEqual(["bbbbbbbbbbb", "aaaaaaaaaaa"]);
    expect(videosToPost(feed, [], 1).map((v) => v.id)).toEqual(["bbbbbbbbbbb"]);
    expect(videosToPost(feed, ["https://www.youtube.com/watch?v=bbbbbbbbbbb"]).map((v) => v.id)).toEqual(["aaaaaaaaaaa"]);
  });
});

describe("daily poll", () => {
  const at = (iso: string) => new Date(iso);

  it("goes out once a day, from 15:00 UTC", () => {
    expect(dailyDue(at("2026-12-27T14:59:00Z"), null)).toBe(false);
    expect(dailyDue(at("2026-12-27T15:01:00Z"), null)).toBe(true);
    expect(dailyDue(at("2026-12-27T18:00:00Z"), Date.parse("2026-12-27T15:01:00Z"))).toBe(false);
    expect(dailyDue(at("2026-12-28T15:01:00Z"), Date.parse("2026-12-27T15:01:00Z"))).toBe(true);
    // A late one does not double up with the next day's.
    expect(dailyDue(at("2026-12-28T15:01:00Z"), Date.parse("2026-12-27T23:30:00Z"))).toBe(false);
  });

  it("makes the model's poll safe to post", () => {
    const poll = cleanPoll({
      question: "Which  one goes first at a party? https://evil.example/x",
      answers: [
        { text: "Salsa", emoji: "💃" },
        { text: "salsa", emoji: "💃" },
        { text: "x".repeat(80), emoji: "not an emoji" },
        { text: "", emoji: "🎵" }
      ]
    });
    expect(poll?.question).toBe("Which one goes first at a party? (link removed)");
    expect(poll?.answers).toEqual([
      { text: "Salsa", emoji: "💃" },
      { text: "x".repeat(55), emoji: "🎵" }
    ]);
    for (const bad of [null, "text", {}, { question: "Long enough question?", answers: [{ text: "One", emoji: "🎵" }] }]) expect(cleanPoll(bad)).toBeNull();
  });

  it("keeps its own polls within Discord's limits and unrepeated while it can", () => {
    for (const p of FALLBACK_POLLS) expect(cleanPoll(p), p.question).toEqual(p);
    const seen = FALLBACK_POLLS.slice(1).map((p) => p.question);
    expect(fallbackPoll(seen, () => 0.99)).toEqual(FALLBACK_POLLS[0]);
    expect(FALLBACK_POLLS).toContain(fallbackPoll(FALLBACK_POLLS.map((p) => p.question)));
  });

  it("only calls a poll unanswered without votes and without people writing after it", () => {
    const poll = (votes: number) => ({ createdTimestamp: 100, poll: { answers: { reduce: (f: any, s: number) => f(s, { voteCount: votes }) } } }) as any;
    const message = (createdTimestamp: number, bot = false, system = false) => ({ createdTimestamp, author: { bot }, system }) as any;
    expect(unanswered(poll(0), [message(50), message(150, true), message(160, false, true)])).toBe(true);
    expect(unanswered(poll(1), [])).toBe(false);
    expect(unanswered(poll(0), [message(150)])).toBe(false);
  });
});

describe("AI answers", () => {
  it("keeps our own links and removes the others", () => {
    expect(stripLinks("See https://bypassmusicbot.com/commands or https://evil.example/a")).toBe("See https://bypassmusicbot.com/commands or (link removed)");
    expect(stripLinks("[here](https://evil.example) and [there](https://bypassmusicbot.com/faq)")).toBe("here and [there](https://bypassmusicbot.com/faq)");
    expect(stripLinks("join discord.gg/abc now")).toBe("join (link removed) now");
    // Look-alikes of our domain, and our name used as a user name.
    expect(stripLinks("https://bypassmusicbot.com.evil.example/x")).toBe("(link removed)");
    expect(stripLinks("https://bypassmusicbot.com@evil.example/x")).toBe("(link removed)");
  });

  it("is not fooled by brackets or mentions inside a link", () => {
    for (const trick of [
      "https://bypassmusicbot.com(@evil.example",
      "https://bypassmusicbot.com)@evil.example",
      "htt<@1>ps://evil.example",
      "htt<@<@1>2>ps://evil.example",
      "[ok](https://bypassmusicbot.com)@evil.example",
      "[Claim [free] top.gg/gift](https://evil.example)",
      "||https://bypassmusicbot.com/||https://evil.example",
      "**https://bypassmusicbot.com/**https://evil.example"
    ]) {
      expect(stripLinks(trick), trick).not.toContain("evil.example");
    }
    for (const fine of ["(see https://bypassmusicbot.com).", "**https://bypassmusicbot.com/faq#play**", "||top.gg/bot/1?ref=a&b=2||", "`www.patreon.com/x`"]) {
      expect(stripLinks(fine)).toBe(fine);
    }
  });

  it("pings nobody", () => {
    expect(stripLinks("@everyone <@123456789012345678> <@&123> hi")).toBe("@\u200beveryone   hi");
  });

  it("leaves ordinary text and commands alone", () => {
    const text = "Use /play, e.g. /radio station:lofi. AC/DC and 24/7 are fine.";
    expect(stripLinks(text)).toBe(text);
  });
});

describe("the week's artists", () => {
  it("names only those asked for in several servers, most servers first", () => {
    const rows = [
      { author: "Solo Artist", plays: 90, guilds: ["a"] },
      { author: "Daft Punk - Topic", plays: 3, guilds: ["a"] },
      { author: "daft punk", plays: 2, guilds: ["b", "c"] },
      { author: "Radiohead", plays: 9, guilds: ["a", "b"] },
      { author: "Unknown", plays: 99, guilds: ["a", "b", "c", "d"] }
    ];
    expect(ARTIST_MIN_SERVERS).toBe(2);
    expect(topArtists(rows)).toEqual(["Daft Punk", "Radiohead"]);
    expect(topArtists(rows, 1)).toEqual(["Daft Punk"]);
  });
});

describe("level roles", () => {
  it("gives the tier's role and takes the old one, leaving other roles alone", () => {
    expect(tierRoleChanges("ticket", ["Crew"])).toEqual({ add: null, remove: [] });
    expect(tierRoleChanges("backstage", ["Crew", "Front Row", "Voter"])).toEqual({ add: "Backstage", remove: ["Front Row"] });
    expect(tierRoleChanges("backstage", ["Backstage"])).toEqual({ add: null, remove: [] });
  });
});

describe("crew XP", () => {
  const DAY = "2026-12-27";
  const start = (): ProfileStats => ({ ...emptyXpState(DAY), lastListenDay: DAY, streak: 1, minutes: 0, songs: 0, requests: 0, artists: [] });
  const listen = (minutes: number, crew: boolean) => {
    let stats = start();
    for (let i = 0; i < minutes; i++) stats = applyListenMinute(stats, { artist: null, newSong: false }, DAY, crew).stats;
    return stats;
  };

  it("is 20% more, up to a daily cap that is also 20% higher", () => {
    expect(listen(100, false).xp).toBe(100);
    expect(listen(100, true).xp).toBe(120);
    expect(listen(600, false).xp).toBe(LISTEN_XP_DAILY_CAP);
    expect(listen(600, true).xp).toBe(CREW_LISTEN_XP_DAILY_CAP);
    expect(CREW_LISTEN_XP_DAILY_CAP).toBe(288);
  });

  it("gives a bonus without touching the day's counters", () => {
    const { stats, award } = awardBonus(start(), 60);
    expect(stats).toMatchObject({ xp: 60, listenXpToday: 0, minutes: 0 });
    expect(award).toMatchObject({ gained: 60, levelBefore: 1, levelAfter: 2 });
  });
});
