import path from "node:path";
import { describe, expect, it } from "vitest";
import { isLocalFileQuery } from "../../services/discordPlayer";

// The player opens a path on the bot's own disk for speech it generated
// (/say). What a member types goes to a search, even when the words happen
// to name a file that is there ("package.json", "cookies.txt").

const FILE = path.resolve(__dirname, "../../package.json");

describe("a play request for a file on the bot's disk", () => {
  it("is one when the code that made the file says so", () => {
    expect(isLocalFileQuery(FILE, { localFile: true })).toBe(true);
  });

  it("is not one for what a member typed, though it names a file that exists", () => {
    expect(isLocalFileQuery(FILE, {})).toBe(false);
    expect(isLocalFileQuery("package.json", {})).toBe(false);
  });

  it("is not one for a link, a folder or a file that is not there", () => {
    expect(isLocalFileQuery("https://example.com/speech.mp3", { localFile: true })).toBe(false);
    expect(isLocalFileQuery(path.dirname(FILE), { localFile: true })).toBe(false);
    expect(isLocalFileQuery(`${FILE}.missing`, { localFile: true })).toBe(false);
  });
});
