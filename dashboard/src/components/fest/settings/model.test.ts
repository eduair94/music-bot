import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PRESET_IDS, PRESET_SETTINGS } from "../../../../../shared/quickSetup";
import { SECTIONS, recommendationPreset, recommendedFor, recommendedValues, resetToRecommended, same, type SectionId } from "./model";

const sectionKeys = (id: SectionId) => SECTIONS.find((s) => s.id === id)!.keys;

describe("recommendationPreset (which preset Settings recommends)", () => {
  it("is null until GET /setup has loaded, so no hint shows a wrong value first", () => {
    expect(recommendationPreset(null)).toBeNull();
    expect(recommendationPreset(undefined)).toBeNull();
  });

  it("is the preset the server applied, whatever is recommended for it now", () => {
    expect(recommendationPreset({ quickSetup: { preset: "friends", undone: false }, recommendedPreset: "community" })).toBe("friends");
    expect(recommendationPreset({ quickSetup: { preset: "djs", undone: false }, recommendedPreset: "friends" })).toBe("djs");
  });

  it("is the server's recommended preset when no setup was applied, or the last one was undone", () => {
    expect(recommendationPreset({ quickSetup: null, recommendedPreset: "friends" })).toBe("friends");
    expect(recommendationPreset({ quickSetup: null, recommendedPreset: "community" })).toBe("community");
    expect(recommendationPreset({ quickSetup: { preset: "djs", undone: true }, recommendedPreset: "friends" })).toBe("friends");
  });
});

describe("recommended values", () => {
  it("take every value a preset writes from that preset", () => {
    for (const preset of PRESET_IDS) {
      const values = recommendedValues(preset);
      for (const [key, value] of Object.entries(PRESET_SETTINGS[preset])) expect(values[key], `${preset}.${key}`).toBe(value);
    }
  });

  it("after a Friends setup recommend autoplay on and no song limit (what the wizard told them)", () => {
    expect(recommendedValues("friends")).toMatchObject({ autoplay: true, maxSongDuration: 0, preventDuplicates: false, defaultVolume: 80 });
    expect(recommendedValues("community")).toMatchObject({ autoplay: false, maxSongDuration: 600 });
  });

  it("fill the rest from the model defaults", () => {
    for (const preset of PRESET_IDS) {
      expect(recommendedValues(preset)).toMatchObject({ maxVolume: 100, voteSkipPercentage: 50, language: "auto" });
    }
  });

  it("only recommend keys that a section saves", () => {
    const saved = new Set(SECTIONS.flatMap((s) => s.keys));
    for (const key of Object.keys(recommendedValues("friends"))) expect(saved.has(key), key).toBe(true);
  });

  it("never recommend channels, lists, roles or 24/7", () => {
    const values = recommendedValues("community");
    for (const key of ["allowedTextChannels", "allowedVoiceChannels", "logChannelId", "disabledCommands", "blacklistedUsers", "stay247", "djRoleId"]) {
      expect(key in values, key).toBe(false);
    }
    expect(recommendedFor("channels", values)).toEqual({});
    expect(recommendedFor("stages", values)).toEqual({});
    expect(recommendedFor("commands", values)).toEqual({});
    expect(recommendedFor("safety", values)).toEqual({});
  });

  it("are none at all before GET /setup has loaded", () => {
    for (const s of SECTIONS) expect(recommendedFor(s.id, null)).toEqual({});
  });
});

describe("resetToRecommended", () => {
  const friends = recommendedValues("friends");
  const community = recommendedValues("community");

  it("sets the draft to the recommended preset's values for that section's keys", () => {
    const next = resetToRecommended({}, "playback", community);
    expect(next.defaultVolume).toBe(PRESET_SETTINGS.community.defaultVolume);
    expect(next.maxQueueSize).toBe(PRESET_SETTINGS.community.maxQueueSize);
    expect(next.maxSongDuration).toBe(PRESET_SETTINGS.community.maxSongDuration);
    expect(next.preventDuplicates).toBe(PRESET_SETTINGS.community.preventDuplicates);
    expect(next.autoplay).toBe(PRESET_SETTINGS.community.autoplay);
    for (const key of Object.keys(next)) expect(sectionKeys("playback"), key).toContain(key);

    const voice = resetToRecommended({}, "voice", community);
    expect(voice).toEqual({ autoLeaveEmpty: PRESET_SETTINGS.community.autoLeaveEmpty, autoLeaveTimeout: PRESET_SETTINGS.community.autoLeaveTimeout });
  });

  it("after a Friends setup never adds a 10-minute song cap", () => {
    const next = resetToRecommended({ maxSongDuration: 900 }, "playback", friends);
    expect(next).toMatchObject({ maxSongDuration: 0, autoplay: true });
  });

  it("overrides earlier edits in that section and keeps edits in the others", () => {
    const edits = { defaultVolume: 30, maxVolume: 60, language: "fr", allowedTextChannels: ["t2"] };
    const next = resetToRecommended(edits, "playback", community);
    expect(next.defaultVolume).toBe(PRESET_SETTINGS.community.defaultVolume);
    expect(next.maxVolume).toBe(100);
    expect(next.language).toBe("fr");
    expect(next.allowedTextChannels).toEqual(["t2"]);
  });

  it("changes only the draft: the input, PRESET_SETTINGS and the recommended values stay as they were", () => {
    const edits = { defaultVolume: 30 };
    const before = JSON.stringify(PRESET_SETTINGS);
    const recommendedBefore = JSON.stringify(community);
    const next = resetToRecommended(edits, "playback", community);
    expect(next).not.toBe(edits);
    expect(edits).toEqual({ defaultVolume: 30 });
    next.defaultVolume = 1;
    expect(JSON.stringify(PRESET_SETTINGS)).toBe(before);
    expect(JSON.stringify(community)).toBe(recommendedBefore);
    expect(Object.isFrozen(community)).toBe(true);
  });

  it("leaves a section without recommendations untouched, and the whole draft before GET /setup has loaded", () => {
    const edits = { allowedTextChannels: ["t2"] };
    expect(resetToRecommended(edits, "channels", community)).toEqual(edits);
    expect(resetToRecommended({ defaultVolume: 30 }, "playback", null)).toEqual({ defaultVolume: 30 });
  });

  it("produces values the section accepts as saved when they match", () => {
    const next = resetToRecommended({}, "look", friends);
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
    for (const key of Object.keys(recommendedValues("friends"))) {
      const row = rows.find((r) => r.includes(`recommended={rec("${key}")}`));
      expect(row, key).toBeTruthy();
    }
  });
});
