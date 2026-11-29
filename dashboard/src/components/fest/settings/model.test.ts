import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RECOMMENDED_SETTINGS } from "../../../../../shared/quickSetup";
import { RECOMMENDED, SECTIONS, recommendedFor, resetToRecommended, same, type SectionId } from "./model";

const sectionKeys = (id: SectionId) => SECTIONS.find((s) => s.id === id)!.keys;

describe("recommended values", () => {
  it("take every value quick setup recommends from RECOMMENDED_SETTINGS", () => {
    for (const [key, value] of Object.entries(RECOMMENDED_SETTINGS)) expect(RECOMMENDED[key], key).toBe(value);
  });

  it("fill the rest from the model defaults", () => {
    expect(RECOMMENDED.maxVolume).toBe(100);
    expect(RECOMMENDED.voteSkipPercentage).toBe(50);
    expect(RECOMMENDED.language).toBe("auto");
  });

  it("only recommend keys that a section saves", () => {
    const saved = new Set(SECTIONS.flatMap((s) => s.keys));
    for (const key of Object.keys(RECOMMENDED)) expect(saved.has(key), key).toBe(true);
  });

  it("never recommend channels, lists, roles or 24/7", () => {
    for (const key of ["allowedTextChannels", "allowedVoiceChannels", "logChannelId", "disabledCommands", "blacklistedUsers", "stay247", "djRoleId"]) {
      expect(key in RECOMMENDED, key).toBe(false);
    }
    expect(recommendedFor("channels")).toEqual({});
    expect(recommendedFor("stages")).toEqual({});
    expect(recommendedFor("commands")).toEqual({});
    expect(recommendedFor("safety")).toEqual({});
  });
});

describe("resetToRecommended", () => {
  it("sets the draft to RECOMMENDED_SETTINGS values for that section's keys", () => {
    const next = resetToRecommended({}, "playback");
    expect(next.defaultVolume).toBe(RECOMMENDED_SETTINGS.defaultVolume);
    expect(next.maxQueueSize).toBe(RECOMMENDED_SETTINGS.maxQueueSize);
    expect(next.maxSongDuration).toBe(RECOMMENDED_SETTINGS.maxSongDuration);
    expect(next.preventDuplicates).toBe(RECOMMENDED_SETTINGS.preventDuplicates);
    expect(next.autoplay).toBe(RECOMMENDED_SETTINGS.autoplay);
    for (const key of Object.keys(next)) expect(sectionKeys("playback"), key).toContain(key);

    const voice = resetToRecommended({}, "voice");
    expect(voice).toEqual({ autoLeaveEmpty: RECOMMENDED_SETTINGS.autoLeaveEmpty, autoLeaveTimeout: RECOMMENDED_SETTINGS.autoLeaveTimeout });
  });

  it("overrides earlier edits in that section and keeps edits in the others", () => {
    const edits = { defaultVolume: 30, maxVolume: 60, language: "fr", allowedTextChannels: ["t2"] };
    const next = resetToRecommended(edits, "playback");
    expect(next.defaultVolume).toBe(RECOMMENDED_SETTINGS.defaultVolume);
    expect(next.maxVolume).toBe(100);
    expect(next.language).toBe("fr");
    expect(next.allowedTextChannels).toEqual(["t2"]);
  });

  it("changes only the draft: the input, RECOMMENDED_SETTINGS and RECOMMENDED stay as they were", () => {
    const edits = { defaultVolume: 30 };
    const before = JSON.stringify(RECOMMENDED_SETTINGS);
    const recommendedBefore = JSON.stringify(RECOMMENDED);
    const next = resetToRecommended(edits, "playback");
    expect(next).not.toBe(edits);
    expect(edits).toEqual({ defaultVolume: 30 });
    next.defaultVolume = 1;
    expect(JSON.stringify(RECOMMENDED_SETTINGS)).toBe(before);
    expect(JSON.stringify(RECOMMENDED)).toBe(recommendedBefore);
    expect(Object.isFrozen(RECOMMENDED)).toBe(true);
  });

  it("leaves a section without recommendations untouched", () => {
    const edits = { allowedTextChannels: ["t2"] };
    expect(resetToRecommended(edits, "channels")).toEqual(edits);
  });

  it("produces values the section accepts as saved when they match", () => {
    const next = resetToRecommended({}, "look");
    expect(same("language", next.language, "auto")).toBe(true);
  });
});

describe("settings field help", () => {
  const source = readFileSync(fileURLToPath(new URL("./sections.tsx", import.meta.url)), "utf8");
  // Each `<FieldRow ...>` opening tag: up to the first `>` that closes the tag (hints may hold JSX, so balance braces).
  const rows = (() => {
    const out: string[] = [];
    let at = source.indexOf("<FieldRow");
    while (at !== -1) {
      let depth = 0;
      let end = at;
      for (; end < source.length; end++) {
        const ch = source[end];
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (ch === ">" && depth === 0) break;
      }
      out.push(source.slice(at, end));
      at = source.indexOf("<FieldRow", end);
    }
    return out;
  })();

  it("finds the field rows", () => {
    expect(rows.length).toBeGreaterThanOrEqual(15);
  });

  it("gives every field a non-empty hint", () => {
    for (const row of rows) {
      const label = /label="([^"]+)"/.exec(row)?.[1] ?? row.slice(0, 60);
      expect(/\shint=(?:"[^"]*\S[^"]*"|\{)/.test(row), label).toBe(true);
    }
  });

  it("shows a recommendation on every field that has one", () => {
    for (const key of Object.keys(RECOMMENDED)) {
      const row = rows.find((r) => r.includes(`recommended={rec("${key}")}`));
      expect(row, key).toBeTruthy();
    }
  });
});
