import { describe, expect, it } from "vitest";
import { readAssistantConfig } from "./config";

describe("readAssistantConfig", () => {
  it("uses the spec defaults and honours overrides", () => {
    const c = readAssistantConfig({});
    expect(c).toMatchObject({ enabled: true, model: "claude-haiku-5-5", effort: "low", maxTokens: 1024, maxConcurrent: 6, dailyBudgetUsd: 3 });
    expect(c.limits).toEqual({ maxRounds: 5, maxToolCallsPerChat: 8, maxCallsPerRound: 4, deadlineMs: 45000 });
    expect(c.rate).toEqual({ anonPer10Min: 10, userPer10Min: 30, userPerDay: 150, globalPerHour: 600 });
    expect(readAssistantConfig({ ASSISTANT_ENABLED: "false", ASSISTANT_ANON_RATE: "abc", ASSISTANT_EFFORT: "max" })).toMatchObject({ enabled: false, rate: { anonPer10Min: 10 }, effort: "low" });
  });

  it("logs no message text by default and only for the exact string `true`", () => {
    expect(readAssistantConfig({}).logMessages).toBe(false);
    expect(readAssistantConfig({ ASSISTANT_LOG_MESSAGES: "true" }).logMessages).toBe(true);
    expect(readAssistantConfig({ ASSISTANT_LOG_MESSAGES: "1" }).logMessages).toBe(false);
    expect(readAssistantConfig({ ASSISTANT_LOG_MESSAGES: "false" }).logMessages).toBe(false);
  });

  it("is enabled for anything but the exact string `false`", () => {
    expect(readAssistantConfig({ ASSISTANT_ENABLED: "true" }).enabled).toBe(true);
    expect(readAssistantConfig({ ASSISTANT_ENABLED: "" }).enabled).toBe(true);
    expect(readAssistantConfig({ ASSISTANT_ENABLED: "0" }).enabled).toBe(true);
    expect(readAssistantConfig({ ASSISTANT_ENABLED: "false" }).enabled).toBe(false);
  });

  it("reads every override from its env var", () => {
    const c = readAssistantConfig({
      ASSISTANT_MODEL: "claude-sonnet-5-5",
      ASSISTANT_EFFORT: "high",
      ASSISTANT_MAX_ROUNDS: "3",
      ASSISTANT_MAX_TOOL_CALLS: "5",
      ASSISTANT_MAX_CALLS_PER_ROUND: "2",
      ASSISTANT_DEADLINE_MS: "30000",
      ASSISTANT_ANON_RATE: "5",
      ASSISTANT_USER_RATE: "20",
      ASSISTANT_USER_DAILY: "100",
      ASSISTANT_GLOBAL_HOURLY: "300",
      ASSISTANT_MAX_CONCURRENT: "2",
      ASSISTANT_DAILY_BUDGET_USD: "1.5",
    });
    expect(c.model).toBe("claude-sonnet-5-5");
    expect(c.effort).toBe("high");
    expect(c.limits).toEqual({ maxRounds: 3, maxToolCallsPerChat: 5, maxCallsPerRound: 2, deadlineMs: 30000 });
    expect(c.rate).toEqual({ anonPer10Min: 5, userPer10Min: 20, userPerDay: 100, globalPerHour: 300 });
    expect(c.maxConcurrent).toBe(2);
    expect(c.dailyBudgetUsd).toBe(1.5);
  });

  it("accepts the three effort values and falls back to low for anything else", () => {
    for (const e of ["low", "medium", "high"] as const) expect(readAssistantConfig({ ASSISTANT_EFFORT: e }).effort).toBe(e);
    for (const e of ["max", "xhigh", "", "LOW", "none"]) expect(readAssistantConfig({ ASSISTANT_EFFORT: e }).effort).toBe("low");
  });

  it("falls back to the default for non-numeric, negative, empty and non-finite numbers", () => {
    for (const v of ["abc", "-1", "", "  ", "NaN", "Infinity", "-Infinity", "1e999", "5x"]) {
      const c = readAssistantConfig({ ASSISTANT_MAX_ROUNDS: v, ASSISTANT_DAILY_BUDGET_USD: v, ASSISTANT_DEADLINE_MS: v });
      expect(c.limits.maxRounds, v).toBe(5);
      expect(c.dailyBudgetUsd, v).toBe(3);
      expect(c.limits.deadlineMs, v).toBe(45000);
    }
  });

  it("accepts zero as a real value (a zero budget closes the feature)", () => {
    const c = readAssistantConfig({ ASSISTANT_DAILY_BUDGET_USD: "0", ASSISTANT_ANON_RATE: "0" });
    expect(c.dailyBudgetUsd).toBe(0);
    expect(c.rate.anonPer10Min).toBe(0);
  });

  it("falls back to the default model when ASSISTANT_MODEL is empty or blank", () => {
    expect(readAssistantConfig({ ASSISTANT_MODEL: "" }).model).toBe("claude-haiku-5-5");
    expect(readAssistantConfig({ ASSISTANT_MODEL: "  " }).model).toBe("claude-haiku-5-5");
  });

  it("reads process.env when no env is passed", () => {
    expect(readAssistantConfig().limits.maxRounds).toBeGreaterThan(0);
  });
});
