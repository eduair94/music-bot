import { describe, expect, it } from "vitest";
import {
  channelCounts,
  countStars,
  displayEmoji,
  emojiMatches,
  headerLine,
  nsfwAllowed,
  parseStarEmoji,
  shouldFetchReactors,
  starboardAction
} from "../../../../modules/starboard/services/starboardLogic";

const ID = "123456789012345678";

describe("parseStarEmoji", () => {
  it("takes a standard emoji as it is", () => {
    expect(parseStarEmoji("⭐")).toEqual({ stored: "⭐", display: "⭐" });
    expect(parseStarEmoji(" 🌟 ")).toEqual({ stored: "🌟", display: "🌟" });
    expect(parseStarEmoji("❤️")?.stored).toBe("❤️");
    expect(parseStarEmoji("👍🏽")?.stored).toBe("👍🏽");
  });

  it("stores a custom emoji by name and id, animated ones marked", () => {
    expect(parseStarEmoji(`<:gold:${ID}>`)).toEqual({ stored: `gold:${ID}`, display: `<:gold:${ID}>` });
    expect(parseStarEmoji(`<a:spin:${ID}>`)).toEqual({ stored: `a:spin:${ID}`, display: `<a:spin:${ID}>` });
  });

  it("refuses plain text, numbers and empty input", () => {
    for (const text of ["star", ":star:", "12", "", "#", "⭐ star", `<:x:${ID}> extra`]) expect(parseStarEmoji(text), text).toBeNull();
  });
});

describe("displayEmoji and emojiMatches", () => {
  it("writes stored emoji back as Discord shows them", () => {
    expect(displayEmoji("⭐")).toBe("⭐");
    expect(displayEmoji(`gold:${ID}`)).toBe(`<:gold:${ID}>`);
    expect(displayEmoji(`a:spin:${ID}`)).toBe(`<a:spin:${ID}>`);
  });

  it("matches custom emoji by id (renamed still counts) and unicode by text", () => {
    expect(emojiMatches(`gold:${ID}`, { id: ID, name: "renamed" })).toBe(true);
    expect(emojiMatches(`a:spin:${ID}`, { id: ID, name: "spin" })).toBe(true);
    expect(emojiMatches(`gold:${ID}`, { id: "999999999999999999", name: "gold" })).toBe(false);
    expect(emojiMatches("⭐", { id: null, name: "⭐" })).toBe(true);
    expect(emojiMatches("❤️", { id: null, name: "❤" })).toBe(true);
    expect(emojiMatches("⭐", { id: null, name: "🌟" })).toBe(false);
    expect(emojiMatches("⭐", { id: ID, name: "⭐" })).toBe(false);
  });
});

describe("counting stars", () => {
  const people = [
    { id: "author", bot: false },
    { id: "a", bot: false },
    { id: "b", bot: false },
    { id: "bot", bot: true }
  ];

  it("counts people, and the author only when self-stars are allowed", () => {
    expect(countStars({ raw: 4, reactors: people, authorId: "author", selfStar: false })).toBe(2);
    expect(countStars({ raw: 4, reactors: people, authorId: "author", selfStar: true })).toBe(3);
  });

  it("estimates low above one page of reactors, and keeps the raw count below the threshold", () => {
    expect(countStars({ raw: 150, reactors: null, authorId: "x", selfStar: false })).toBe(149);
    expect(countStars({ raw: 150, reactors: null, authorId: "x", selfStar: true })).toBe(150);
    expect(countStars({ raw: 2, reactors: null, authorId: "x", selfStar: false })).toBe(2);
  });

  it("asks for the reactor list only when the message could be on the board", () => {
    expect(shouldFetchReactors(2, 3, false)).toBe(false);
    expect(shouldFetchReactors(3, 3, false)).toBe(true);
    expect(shouldFetchReactors(1, 3, true)).toBe(true);
    expect(shouldFetchReactors(0, 3, true)).toBe(false);
    expect(shouldFetchReactors(101, 3, true)).toBe(false);
  });
});

describe("starboardAction", () => {
  it("posts a message that reaches the threshold, and nothing below it", () => {
    expect(starboardAction({ stars: 3, threshold: 3, posted: false, removeBelow: true })).toBe("post");
    expect(starboardAction({ stars: 2, threshold: 3, posted: false, removeBelow: true })).toBe("none");
  });

  it("updates a posted count, and leaves an unchanged one alone", () => {
    expect(starboardAction({ stars: 5, threshold: 3, posted: true, removeBelow: true, current: 4 })).toBe("update");
    expect(starboardAction({ stars: 4, threshold: 3, posted: true, removeBelow: true, current: 4 })).toBe("none");
  });

  it("removes a post that drops below, unless the server keeps posts", () => {
    expect(starboardAction({ stars: 2, threshold: 3, posted: true, removeBelow: true, current: 3 })).toBe("remove");
    expect(starboardAction({ stars: 0, threshold: 3, posted: true, removeBelow: true, current: 3 })).toBe("remove");
    expect(starboardAction({ stars: 2, threshold: 3, posted: true, removeBelow: false, current: 3 })).toBe("update");
  });
});

describe("where stars count", () => {
  const config = { channelId: "board", ignoredChannelIds: ["muted", "forum"] };

  it("ignores the board itself, ignored channels and threads of ignored channels", () => {
    expect(channelCounts(config, "general", null)).toBe(true);
    expect(channelCounts(config, "board", null)).toBe(false);
    expect(channelCounts(config, "thread", "board")).toBe(false);
    expect(channelCounts(config, "muted", null)).toBe(false);
    expect(channelCounts(config, "post", "forum")).toBe(false);
    expect(channelCounts(config, "thread", "general")).toBe(true);
  });

  it("never moves age-restricted messages into a channel that isn't", () => {
    expect(nsfwAllowed(false, false, false)).toBe(true);
    expect(nsfwAllowed(true, false, true)).toBe(false);
    expect(nsfwAllowed(true, true, false)).toBe(false);
    expect(nsfwAllowed(true, true, true)).toBe(true);
  });
});

describe("headerLine", () => {
  it("shows the emoji, count, channel and a jump link", () => {
    const url = "https://discord.com/channels/1/2/3";
    expect(headerLine({ emoji: "⭐", stars: 5, channelId: "2", url, jumpLabel: "Jump to message" })).toBe(
      `⭐ **5** · <#2> · [Jump to message](${url})`
    );
    expect(headerLine({ emoji: `gold:${ID}`, stars: 1, channelId: "2", url, jumpLabel: "Jump" })).toBe(`<:gold:${ID}> **1** · <#2> · [Jump](${url})`);
  });
});
