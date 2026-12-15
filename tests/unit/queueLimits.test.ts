import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_QUEUE_SIZE,
  FOUNDER_MAX_QUEUE_SIZE,
  MAX_QUEUE_SIZE_SETTING,
  OLD_DEFAULT_MAX_QUEUE_SIZE,
  queueCapFor
} from "../../shared/queueLimits";

describe("queue limits", () => {
  it("raises the default from the old 100 and keeps it within what a server can set", () => {
    expect(OLD_DEFAULT_MAX_QUEUE_SIZE).toBe(100);
    expect(DEFAULT_MAX_QUEUE_SIZE).toBe(500);
    expect(DEFAULT_MAX_QUEUE_SIZE).toBeLessThanOrEqual(MAX_QUEUE_SIZE_SETTING);
    expect(FOUNDER_MAX_QUEUE_SIZE).toBeGreaterThan(DEFAULT_MAX_QUEUE_SIZE);
  });
});

describe("queueCapFor", () => {
  it("is the server's limit for everyone without the perk", () => {
    expect(queueCapFor(DEFAULT_MAX_QUEUE_SIZE, false)).toBe(DEFAULT_MAX_QUEUE_SIZE);
    expect(queueCapFor(40, false)).toBe(40);
  });

  it("lets a Founder fill the queue to the Founder limit on a server at or above the default", () => {
    expect(queueCapFor(DEFAULT_MAX_QUEUE_SIZE, true)).toBe(FOUNDER_MAX_QUEUE_SIZE);
    expect(queueCapFor(700, true)).toBe(FOUNDER_MAX_QUEUE_SIZE);
  });

  it("keeps a limit admins set below the default: their choice wins over the perk", () => {
    expect(queueCapFor(50, true)).toBe(50);
    expect(queueCapFor(DEFAULT_MAX_QUEUE_SIZE - 1, true)).toBe(DEFAULT_MAX_QUEUE_SIZE - 1);
  });
});
