import { describe, expect, it } from "vitest";

// What a member reads when a link gives nothing and the lookup knows why
// (PlayError "noResults" with a `reason`): the reason and what to do, not
// "Nothing found for <link>". 12-19: a returning server pasted 4 Spotify
// playlists in a row from the web player; 3 were private, each answered
// "Nothing found", and they gave up on Spotify.

import { PlayError } from "../../services/discordPlayer";
import { playErrorMessage } from "../../utils/playFlow";

describe("playErrorMessage for a link the service refused", () => {
  it("tells a private Spotify playlist apart and says how to make it playable", () => {
    const link = "https://open.spotify.com/playlist/46A0f1BwLuFXxsoNRe49sO";
    const text = playErrorMessage(new PlayError("noResults", { query: link, reason: "spotifyPrivate" }), link);

    expect(text).toContain("private");
    expect(text).toContain("Make public");
    expect(text).not.toContain("Nothing found");
  });

  it("says how to play Liked Songs or a personal mix, which nobody can make public", () => {
    const link = "https://open.spotify.com/collection/tracks";
    const text = playErrorMessage(new PlayError("noResults", { query: link, reason: "spotifyPersonal" }), link);

    expect(text).toContain("public playlist");
    expect(text).not.toContain("Make public");
    expect(text).not.toContain("Nothing found");
  });

  it("says that a podcast is only on Spotify, and what would play", () => {
    const link = "https://open.spotify.com/episode/2YgUPxftDbrrw6q0kaXEfy";
    const text = playErrorMessage(new PlayError("noResults", { query: link, reason: "spotifyPodcast" }), link);

    expect(text).toContain("only on Spotify");
    expect(text).toContain("YouTube");
    expect(text).not.toContain("Nothing found");
  });

  it("keeps the plain 'Nothing found' when the lookup has no reason", () => {
    expect(playErrorMessage(new PlayError("noResults", { query: "x" }), "zzzz")).toContain("Nothing found");
  });
});
