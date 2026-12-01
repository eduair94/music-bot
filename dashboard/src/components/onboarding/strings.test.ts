import { describe, expect, it } from "vitest";
import {
  PRESET_IDS,
  buildApply,
  describePreset,
  diffForSummary,
  type SetupWarning,
  type SummaryKey,
} from "../../../../shared/quickSetup";
import { englishT as t, formatValue, isChangeKey, languageName, recommendedLabel } from "./strings";

const words = (key: string) => (isChangeKey(key) ? t(`changes.${key}`) : "");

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
    for (const key of ALL_SUMMARY_KEYS) expect(t(`summaryLines.${key}`).trim(), key).not.toMatch(/^$|^onboarding\./);
  });

  it("labels every line a preset can produce", () => {
    for (const preset of PRESET_IDS) for (const key of describePreset(preset)) expect(t(`summaryLines.${key}`).trim(), key).not.toMatch(/^$|^onboarding\./);
  });
});

describe("warnings", () => {
  it("has a non-empty label and two actions for every SetupWarning", () => {
    for (const w of ALL_WARNINGS) {
      expect(t(`warnings.${w}.text`).trim(), w).toBeTruthy();
      for (const action of [t(`warnings.${w}.pick`), t(`warnings.${w}.friends`)]) expect(action.trim(), w).not.toMatch(/^$|^onboarding\./);
    }
  });

  it("uses the agreed copy verbatim", () => {
    expect(t("warnings.no_dj_role.text")).toBe("No DJ role: only admins (and anyone alone with Bypass) will control volume, the queue and stopping.");
    expect([t("warnings.no_dj_role.pick"), t("warnings.no_dj_role.friends")]).toEqual(["Pick a DJ role", "Use Friends instead"]);
    expect(t("warnings.empty_role.text")).toBe(
      "Nobody has this role yet — until someone does, only admins (and anyone alone with Bypass) can control the music.",
    );
    expect(t("warnings.role_count_unknown.text")).toBe("Make sure someone has this role, or only admins will control the music.");
  });
});

describe("other copy", () => {
  it("names and describes every preset", () => {
    for (const preset of PRESET_IDS) {
      expect(t(`presets.${preset}.name`).trim()).not.toMatch(/^$|^onboarding\./);
      expect(t(`presets.${preset}.blurb`).trim()).not.toMatch(/^$|^onboarding\./);
      expect(t(`presets.${preset}.recommendedWhy`).trim()).not.toMatch(/^$|^onboarding\./);
    }
  });

  it("labels every wizard step", () => {
    for (const step of ["preset", "role", "language", "channel", "summary"] as const) expect(t(`steps.${step}`).trim()).toBeTruthy();
  });

  it("labels the automatic language as agreed", () => {
    expect(t("language.auto")).toBe("Each member’s own Discord language (recommended)");
    expect(languageName("auto", t)).toBe(t("language.auto"));
  });

  it("explains who can apply to members who cannot", () => {
    expect(t("readOnly.title").startsWith("Ask a server admin")).toBe(true);
  });

  it("labels and formats every setting the summary can list", () => {
    const names = { channel: (id: string) => `#${id}`, language: (code: string) => code };
    for (const preset of PRESET_IDS) {
      const result = buildApply({}, { preset, djRoleId: null, language: "fr", textChannel: "c1" }, { surface: "web", userId: "u", now: new Date(0) });
      if (result.noop) throw new Error("expected a change");
      for (const change of diffForSummary({}, result.set)) {
        expect(words(change.key).trim(), change.key).toBeTruthy();
        expect(formatValue(change.key, change.after, names, t).trim(), change.key).toBeTruthy();
        expect(formatValue(change.key, change.before, names, t).trim(), change.key).toBeTruthy();
      }
    }
  });

  it("formats values in plain words", () => {
    const names = { channel: (id: string) => (id === "t2" ? "#music" : null), language: (code: string) => languageName(code, t) };
    expect(formatValue("autoplay", true, names, t)).toBe("On");
    expect(formatValue("autoplay", false, names, t)).toBe("Off");
    expect(formatValue("maxSongDuration", 0, names, t)).toBe("No limit");
    expect(formatValue("maxSongDuration", 600, names, t)).toBe("10 minutes");
    expect(formatValue("maxQueueSize", 200, names, t)).toBe("200 songs");
    expect(formatValue("defaultVolume", 70, names, t)).toBe("70%");
    expect(formatValue("autoLeaveTimeout", 300, names, t)).toBe("5 minutes");
    expect(formatValue("allowedTextChannels", [], names, t)).toBe("Any channel");
    expect(formatValue("allowedTextChannels", ["t2"], names, t)).toBe("#music");
    expect(formatValue("allowedTextChannels", ["t2", "gone"], names, t)).toBe("#music + 1 more");
    expect(formatValue("language", "auto", names, t)).toBe(t("language.auto"));
    expect(formatValue("autoplay", null, names, t)).toBe("Default");
    expect(formatValue("maxSongDuration", 30, names, t)).toBe("30 seconds");
    expect(formatValue("autoLeaveTimeout", 3600, names, t)).toBe("1 hour");
    expect(formatValue("maxQueueSize", 1, names, t)).toBe("1 song");
    expect(formatValue("allowedTextChannels", ["gone", "gone2"], names, t)).toBe("2 channels");
  });

  it("formats recommended values for the settings page", () => {
    expect(recommendedLabel("defaultVolume", 70)).toBe("70%");
    expect(recommendedLabel("language", "auto")).toBe("Automatic");
    expect(recommendedLabel("autoplay", true)).toBe("On");
  });
});
