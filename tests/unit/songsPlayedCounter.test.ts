import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

const COMMANDS = join(__dirname, "../../commands");

/**
 * A song is counted where it starts: the playerStart listener in
 * services/discordPlayer.ts (tests/unit/trackLifecycle.test.ts). A command
 * that counts it as well counts it twice, and counts a song that was only
 * queued, or never played at all.
 */
describe("the server's songs-played counter", () => {
  it("is left to the player: no command adds to it", () => {
    const counting = readdirSync(COMMANDS, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => readFileSync(join(COMMANDS, file), "utf8").includes("incrementSongPlayed"));

    expect(counting).toEqual([]);
  });
});
