import { describe, expect, it } from "vitest";
import { commandTextKey } from "../../utils/i18n";

describe("the catalog key of a command's builder text", () => {
  it("is <command>.description when the command has its own namespace", () => {
    expect(commandTextKey("play", "Play a song, playlist or live stream from YouTube, Spotify, SoundCloud, Tidal, Bandcamp, Twitch…")).toBe("play.description");
  });

  // /station and /podcast keep their strings under "stations" and "podcasts".
  it("is found by the English text when the namespace is named otherwise", () => {
    expect(commandTextKey("station", "Play an internet radio station")).toBe("stations.description");
    expect(commandTextKey("podcast", "Play a podcast episode")).toBe("podcasts.description");
  });

  it("is undefined for a text with no key", () => {
    expect(commandTextKey("station", "Words no catalog holds")).toBeUndefined();
  });
});
