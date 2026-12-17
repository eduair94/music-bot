import { afterEach, describe, expect, it, vi } from "vitest";
import { emitActivity, onActivity } from "../../structs/activityEvents";

describe("activity events", () => {
  const off: Array<() => void> = [];
  afterEach(() => {
    off.splice(0).forEach((fn) => fn());
    vi.restoreAllMocks();
  });

  it("delivers to subscribers until they unsubscribe", () => {
    const seen: string[] = [];
    const stop = onActivity("listenMinute", ({ userId }) => void seen.push(userId));
    emitActivity("listenMinute", { userId: "a", guildId: "g" });
    emitActivity("songRequested", { userId: "b", guildId: "g" });
    stop();
    emitActivity("listenMinute", { userId: "c", guildId: "g" });
    expect(seen).toEqual(["a"]);
  });

  it("never lets a failing listener break the emitter or the others", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen: string[] = [];
    off.push(
      onActivity("songRequested", () => {
        throw new Error("sync");
      }),
      onActivity("songRequested", async () => {
        throw new Error("async");
      }),
      onActivity("songRequested", ({ userId }) => void seen.push(userId))
    );
    expect(() => emitActivity("songRequested", { userId: "u", guildId: "g" })).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    expect(seen).toEqual(["u"]);
    expect(warn).toHaveBeenCalled();
  });
});
