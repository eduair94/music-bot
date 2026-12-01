import { describe, expect, it } from "vitest";
import { errorMessage, formatWait, strings } from "./strings";

describe("strings", () => {
  it("carries the footer note exactly", () => {
    expect(strings.footerNote).toBe("AI answers can be wrong. Actions use your own permissions.");
  });

  it("has no empty copy", () => {
    for (const [key, value] of Object.entries(strings)) {
      if (typeof value === "string") expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });
});

describe("errorMessage", () => {
  it("has a message for every code, including a network failure", () => {
    for (const code of ["disabled", "rate_limited", "budget_exhausted", "busy", "unavailable", "timeout", "invalid", "upstream", "aborted", "network"] as const) {
      expect(errorMessage(code).length, code).toBeGreaterThan(10);
    }
  });

  it("says how long to wait when rate limited", () => {
    expect(errorMessage("rate_limited", 90)).toContain("2 minutes");
    expect(errorMessage("rate_limited", 30)).toContain("30 seconds");
    expect(errorMessage("rate_limited")).not.toContain("undefined");
  });
});

describe("formatWait", () => {
  it("rounds up and pluralises", () => {
    expect(formatWait(0)).toBe("1 second");
    expect(formatWait(1)).toBe("1 second");
    expect(formatWait(45)).toBe("45 seconds");
    expect(formatWait(60)).toBe("1 minute");
    expect(formatWait(61)).toBe("2 minutes");
    expect(formatWait(3600)).toBe("1 hour");
    expect(formatWait(7201)).toBe("3 hours");
  });

  it("copes with junk", () => {
    expect(formatWait(Number.NaN)).toBe("a moment");
    expect(formatWait(-5)).toBe("a moment");
  });
});

describe("confirm and chip copy (final review I, O)", () => {
  it("has a neutral line for a card used before and for a tool waiting on sign-in", () => {
    expect(strings.confirmHandled).toBe("Already handled");
    expect(strings.toolSignIn).toBe("Sign in needed");
  });
});
