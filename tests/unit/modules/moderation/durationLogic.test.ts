import { describe, expect, it } from "vitest";
import {
  durationProblem,
  formatDuration,
  MAX_LOCKDOWN_MS,
  MAX_TIMEOUT_MS,
  parseDuration
} from "../../../../modules/moderation/services/durationLogic";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("parseDuration", () => {
  it("reads the short forms moderators type", () => {
    expect(parseDuration("10m")).toBe(10 * MIN);
    expect(parseDuration("2h")).toBe(2 * HOUR);
    expect(parseDuration("1d")).toBe(DAY);
    expect(parseDuration("1w")).toBe(7 * DAY);
    expect(parseDuration("45s")).toBe(45_000);
  });

  it("adds up combined units, with or without spaces", () => {
    expect(parseDuration("1h30m")).toBe(90 * MIN);
    expect(parseDuration("1d 12h")).toBe(DAY + 12 * HOUR);
    expect(parseDuration("2 hours 15 minutes")).toBe(2 * HOUR + 15 * MIN);
    expect(parseDuration("1.5h")).toBe(90 * MIN);
  });

  it("is case-insensitive and reads a bare number as minutes", () => {
    expect(parseDuration("2H")).toBe(2 * HOUR);
    expect(parseDuration("15")).toBe(15 * MIN);
  });

  it("refuses text that is not a duration", () => {
    for (const input of ["", "   ", "soon", "2x", "1h foo", "h", "-5m", "0m", null, undefined]) {
      expect(parseDuration(input as string)).toBeNull();
    }
  });
});

describe("durationProblem", () => {
  it("accepts Discord's 28-day timeout limit exactly and refuses past it", () => {
    expect(durationProblem(parseDuration("28d"), MAX_TIMEOUT_MS)).toBeNull();
    expect(durationProblem(parseDuration("29d"), MAX_TIMEOUT_MS)).toBe("tooLong");
  });

  it("keeps lockdowns within 24 hours", () => {
    expect(durationProblem(parseDuration("24h"), MAX_LOCKDOWN_MS)).toBeNull();
    expect(durationProblem(parseDuration("25h"), MAX_LOCKDOWN_MS)).toBe("tooLong");
  });

  it("calls unparseable input invalid and seconds-long input too short", () => {
    expect(durationProblem(null, MAX_TIMEOUT_MS)).toBe("invalid");
    expect(durationProblem(parseDuration("5s"), MAX_TIMEOUT_MS)).toBe("tooShort");
  });
});

describe("formatDuration", () => {
  it("shows the two largest units", () => {
    expect(formatDuration(90 * MIN)).toBe("1h 30m");
    expect(formatDuration(DAY + 30 * MIN)).toBe("1d 30m");
    expect(formatDuration(MAX_TIMEOUT_MS - 1000)).toBe("27d 23h");
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(0)).toBe("0s");
  });

  it("round-trips through parseDuration", () => {
    for (const ms of [10 * MIN, 2 * HOUR, DAY, 90 * MIN, 7 * DAY]) expect(parseDuration(formatDuration(ms))).toBe(ms);
  });
});
