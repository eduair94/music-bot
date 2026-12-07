import { describe, expect, it } from "vitest";
import { parsePlayCustomId } from "../../services/guessGame";
import { gameEvent } from "../../services/telemetry/events";

describe("parsePlayCustomId", () => {
  it("reads the panel button as a default game", () => {
    expect(parsePlayCustomId(["panel"])).toEqual({ source: "panel", genre: "top", rounds: 5 });
  });

  it("reads Play again with its genre and rounds, without any game id", () => {
    expect(parsePlayCustomId(["again", "80s", "7"])).toEqual({ source: "again", genre: "80s", rounds: 7 });
  });

  it("falls back to top hits and clamps rounds for a tampered id", () => {
    expect(parsePlayCustomId(["again", "jazz", "99"])).toEqual({ source: "again", genre: "top", rounds: 15 });
    expect(parsePlayCustomId(["again", "pop", "1"])).toEqual({ source: "again", genre: "pop", rounds: 3 });
  });

  it("uses the default round count when rounds is not a number", () => {
    expect(parsePlayCustomId(["again", "rock", "x"])).toEqual({ source: "again", genre: "rock", rounds: 5 });
  });

  it("reads Stop the music and start the game like Play again: the game that was asked for", () => {
    expect(parsePlayCustomId(["stop", "80s", "7"])).toEqual({ source: "stop", genre: "80s", rounds: 7 });
    expect(parsePlayCustomId(["stop", "jazz", "99"])).toEqual({ source: "stop", genre: "top", rounds: 15 });
  });

  it("rejects an unknown action", () => {
    expect(parsePlayCustomId(["nope"])).toBeNull();
    expect(parsePlayCustomId([])).toBeNull();
  });
});

describe("gameEvent", () => {
  it("builds a guess start record with its source", () => {
    const event = gameEvent({ guildId: "g", userId: "u", source: "panel", rounds: 5, genre: "top" });
    expect(event).toMatchObject({ kind: "game", game: "guess", event: "start", source: "panel", guildId: "g", userId: "u", rounds: 5, genre: "top" });
    expect(event.ts).toBeInstanceOf(Date);
  });
});
