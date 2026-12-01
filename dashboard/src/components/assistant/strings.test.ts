import { describe, expect, it } from "vitest";
import assistant from "../../../messages/en/assistant.json";
import { ERROR_CODES, errorWait, waitFor } from "./strings";

describe("assistant copy", () => {
  it("carries the footer note exactly", () => {
    expect(assistant.footerNote).toBe("AI answers can be wrong. Actions use your own permissions.");
  });

  it("has no empty copy", () => {
    const walk = (node: unknown, path: string) => {
      if (typeof node === "string") expect(node.trim().length, path).toBeGreaterThan(0);
      else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`);
    };
    walk(assistant, "assistant");
  });

  it("has a line for every error code, including a network failure", () => {
    for (const code of ERROR_CODES) expect((assistant.errors[code] ?? "").length, code).toBeGreaterThan(10);
  });

  it("has a neutral line for a card used before and for a tool waiting on sign-in (final review I, O)", () => {
    expect(assistant.confirmHandled).toBe("Already handled");
    expect(assistant.toolSignIn).toBe("Sign in needed");
  });
});

describe("errorWait", () => {
  it("says how long to wait only when rate limited with a delay", () => {
    expect(errorWait("rate_limited", 90)).toEqual({ unit: "minute", count: 2 });
    expect(errorWait("rate_limited", 30)).toEqual({ unit: "second", count: 30 });
    expect(errorWait("rate_limited")).toBeNull();
    expect(errorWait("busy", 30)).toBeNull();
  });
});

describe("waitFor", () => {
  it("rounds up and never says zero", () => {
    expect(waitFor(0)).toEqual({ unit: "second", count: 1 });
    expect(waitFor(1)).toEqual({ unit: "second", count: 1 });
    expect(waitFor(45)).toEqual({ unit: "second", count: 45 });
    expect(waitFor(60)).toEqual({ unit: "minute", count: 1 });
    expect(waitFor(61)).toEqual({ unit: "minute", count: 2 });
    expect(waitFor(3600)).toEqual({ unit: "hour", count: 1 });
    expect(waitFor(7201)).toEqual({ unit: "hour", count: 3 });
  });

  it("copes with junk", () => {
    expect(waitFor(Number.NaN)).toBeNull();
    expect(waitFor(-5)).toBeNull();
  });
});
