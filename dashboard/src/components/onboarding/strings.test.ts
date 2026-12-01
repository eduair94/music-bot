import { describe, expect, it } from "vitest";
import {
  PRESET_IDS,
  buildApply,
  describePreset,
  diffForSummary,
  type SetupWarning,
  type SummaryKey,
} from "../../../../shared/quickSetup";
import { CHANGE_LABELS, PRESET_COPY, S, STEP_LABELS, SUMMARY_LINES, WARNINGS, formatValue } from "./strings";

// `satisfies` makes tsc fail when a key is added to (or removed from) the union.
const ALL_SUMMARY_KEYS = Object.keys({
  "play.everyone": true,
  "play.dj": true,
  "skip.everyone": true,
  "skip.vote": true,
  "skip.dj": true,
  "control.everyone": true,
  "control.dj": true,
  requesterOwn: true,
  "autoplay.on": true,
  "autoplay.off": true,
  "duplicates.blocked": true,
  "songLimit.10min": true,
  aloneIsDj: true,
} satisfies Record<SummaryKey, true>) as SummaryKey[];

const ALL_WARNINGS = Object.keys({
  no_dj_role: true,
  empty_role: true,
  role_count_unknown: true,
} satisfies Record<SetupWarning, true>) as SetupWarning[];

describe("summary lines", () => {
  it("has a non-empty label for every SummaryKey", () => {
    for (const key of ALL_SUMMARY_KEYS) expect(SUMMARY_LINES[key]?.trim(), key).toBeTruthy();
  });

  it("labels every line a preset can produce", () => {
    for (const preset of PRESET_IDS) for (const key of describePreset(preset)) expect(SUMMARY_LINES[key]?.trim(), key).toBeTruthy();
  });
});

describe("warnings", () => {
  it("has a non-empty label and two actions for every SetupWarning", () => {
    for (const w of ALL_WARNINGS) {
      expect(WARNINGS[w]?.text.trim(), w).toBeTruthy();
      expect(WARNINGS[w].actions).toHaveLength(2);
      for (const action of WARNINGS[w].actions) expect(action.trim(), w).toBeTruthy();
    }
  });

  it("uses the agreed copy verbatim", () => {
    expect(WARNINGS.no_dj_role.text).toBe("No DJ role: only admins (and anyone alone with Bypass) will control volume, the queue and stopping.");
    expect(WARNINGS.no_dj_role.actions).toEqual(["Pick a DJ role", "Use Friends instead"]);
    expect(WARNINGS.empty_role.text).toBe(
      "Nobody has this role yet — until someone does, only admins (and anyone alone with Bypass) can control the music.",
    );
    expect(WARNINGS.role_count_unknown.text).toBe("Make sure someone has this role, or only admins will control the music.");
  });
});

describe("other copy", () => {
  it("names and describes every preset", () => {
    for (const preset of PRESET_IDS) {
      expect(PRESET_COPY[preset].name.trim()).toBeTruthy();
      expect(PRESET_COPY[preset].blurb.trim()).toBeTruthy();
    }
  });

  it("labels every wizard step", () => {
    for (const step of ["preset", "role", "language", "channel", "summary"] as const) expect(STEP_LABELS[step].trim()).toBeTruthy();
  });

  it("labels the automatic language as agreed", () => {
    expect(S.language.auto).toBe("Each member's own Discord language (recommended)");
  });

  it("explains who can apply to members who cannot", () => {
    expect(S.readOnly.title.startsWith("Ask a server admin")).toBe(true);
  });

  it("labels and formats every setting the summary can list", () => {
    const names = { channel: (id: string) => `#${id}`, language: (code: string) => code };
    for (const preset of PRESET_IDS) {
      const result = buildApply({}, { preset, djRoleId: null, language: "fr", textChannel: "c1" }, { surface: "web", userId: "u", now: new Date(0) });
      if (result.noop) throw new Error("expected a change");
      for (const change of diffForSummary({}, result.set)) {
        expect(CHANGE_LABELS[change.key]?.trim(), change.key).toBeTruthy();
        expect(formatValue(change.key, change.after, names).trim(), change.key).toBeTruthy();
        expect(formatValue(change.key, change.before, names).trim(), change.key).toBeTruthy();
      }
    }
  });

  it("formats values in plain words", () => {
    const names = { channel: (id: string) => (id === "t2" ? "#music" : null), language: (code: string) => (code === "auto" ? S.language.auto : code) };
    expect(formatValue("autoplay", true, names)).toBe("On");
    expect(formatValue("autoplay", false, names)).toBe("Off");
    expect(formatValue("maxSongDuration", 0, names)).toBe("No limit");
    expect(formatValue("maxSongDuration", 600, names)).toBe("10 minutes");
    expect(formatValue("maxQueueSize", 200, names)).toBe("200 songs");
    expect(formatValue("defaultVolume", 70, names)).toBe("70%");
    expect(formatValue("autoLeaveTimeout", 300, names)).toBe("5 minutes");
    expect(formatValue("allowedTextChannels", [], names)).toBe("Any channel");
    expect(formatValue("allowedTextChannels", ["t2"], names)).toBe("#music");
    expect(formatValue("allowedTextChannels", ["t2", "gone"], names)).toBe("#music + 1 more");
    expect(formatValue("language", "auto", names)).toBe(S.language.auto);
    expect(formatValue("autoplay", null, names)).toBe("Default");
  });
});
