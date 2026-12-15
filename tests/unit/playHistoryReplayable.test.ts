import { describe, expect, it } from "vitest";
import { isReplayable } from "../../services/playHistory";

describe("what the play history keeps to play again", () => {
  it("keeps links, bridged searches, stations and podcast episodes", () => {
    expect(isReplayable("https://www.youtube.com/watch?v=aaaaaaaaaaa")).toBe(true);
    expect(isReplayable("ytsearch1:Artist - Song audio")).toBe(true);
    expect(isReplayable("bypass-station:id=ef07dbb2-1176-4b09-bb87-9e841300c3cf")).toBe(true);
    expect(isReplayable("bypass-podcast:show=173001861&episode=0123456789ab")).toBe(true);
  });

  it("leaves out local files and spoken clips", () => {
    expect(isReplayable("/app/temp/tts-123.mp3")).toBe(false);
    expect(isReplayable("https://replicate.delivery/abc/out.wav")).toBe(false);
  });
});
