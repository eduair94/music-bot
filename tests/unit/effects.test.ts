import { describe, expect, it } from "vitest";
import { activeEffectLabels, activeEffects, bassLevel, clearEffects, setBassBoost, setEffect } from "../../services/effects";
import { i18n } from "../../utils/i18n";

/**
 * A queue whose FFmpeg filter list behaves like discord-player's: every call
 * that changes the list restarts the stream once (the pause a listener hears),
 * and a call that leaves it as it was does nothing.
 */
function fakeQueue(initial: string[] = []) {
  let filters = [...initial];
  const restarts: string[][] = [];
  const apply = async (next: string[]) => {
    if (next.length === filters.length && next.every((f) => filters.includes(f))) return false;
    filters = [...new Set(next)];
    restarts.push([...filters]);
    return true;
  };
  const ffmpeg = {
    getFiltersEnabled: () => filters,
    setFilters: (list: string[]) => apply(list),
    toggle: (list: string[]) => apply(filters.filter((f) => !list.includes(f)).concat(list.filter((f) => !filters.includes(f))))
  };
  return { queue: { filters: { ffmpeg } } as any, restarts, enabled: () => filters };
}

describe("setBassBoost", () => {
  it("changes the level with a single stream restart", async () => {
    const { queue, restarts, enabled } = fakeQueue(["nightcore", "bassboost_low"]);

    expect(await setBassBoost(queue, "high")).toEqual({ wasActive: true });

    expect(enabled()).toEqual(["nightcore", "bassboost_high"]);
    expect(restarts).toHaveLength(1);
    expect(bassLevel(queue)).toBe("high");
  });

  it("does not restart the stream for the level that is already on", async () => {
    const { queue, restarts } = fakeQueue(["bassboost"]);

    expect(await setBassBoost(queue, "medium")).toEqual({ wasActive: true });

    expect(restarts).toHaveLength(0);
  });

  it("turns the boost on and off", async () => {
    const { queue, restarts, enabled } = fakeQueue(["karaoke"]);

    expect(await setBassBoost(queue, "low")).toEqual({ wasActive: false });
    expect(enabled()).toEqual(["karaoke", "bassboost_low"]);
    expect(await setBassBoost(queue, "off")).toEqual({ wasActive: true });
    expect(enabled()).toEqual(["karaoke"]);
    expect(await setBassBoost(queue, "off")).toEqual({ wasActive: false });
    expect(restarts).toHaveLength(2);
  });
});

describe("setEffect", () => {
  it("swaps nightcore and vaporwave with a single stream restart", async () => {
    const { queue, restarts, enabled } = fakeQueue(["vaporwave", "karaoke"]);

    expect(await setEffect(queue, "nightcore", true)).toBe(true);

    expect(enabled()).toEqual(["karaoke", "nightcore"]);
    expect(restarts).toHaveLength(1);
  });

  it("toggles an effect when no state is given", async () => {
    const { queue, restarts, enabled } = fakeQueue();

    expect(await setEffect(queue, "8d", null)).toBe(true);
    expect(enabled()).toEqual(["8D"]);
    expect(await setEffect(queue, "8d", null)).toBe(false);
    expect(enabled()).toEqual([]);
    expect(restarts).toHaveLength(2);
  });

  it("leaves the stream alone when the effect is already as asked", async () => {
    const { queue, restarts } = fakeQueue(["nightcore"]);

    expect(await setEffect(queue, "nightcore", true)).toBe(true);
    expect(await setEffect(queue, "karaoke", false)).toBe(false);

    expect(restarts).toHaveLength(0);
  });

  it("turning the rival off does not touch the other one", async () => {
    const { queue, enabled } = fakeQueue(["nightcore"]);

    expect(await setEffect(queue, "vaporwave", false)).toBe(false);

    expect(enabled()).toEqual(["nightcore"]);
  });

  it("treats bass boost as on = medium", async () => {
    const { queue, restarts } = fakeQueue();

    expect(await setEffect(queue, "bassboost", null)).toBe(true);
    expect(bassLevel(queue)).toBe("medium");
    expect(await setEffect(queue, "bassboost", true)).toBe(true);
    expect(await setEffect(queue, "bassboost", false)).toBe(false);
    expect(bassLevel(queue)).toBe("off");
    expect(restarts).toHaveLength(2);
  });

  it("rejects an effect it does not know", async () => {
    await expect(setEffect(fakeQueue().queue, "chipmunk", true)).rejects.toThrow("Unknown effect: chipmunk");
  });
});

describe("clearEffects", () => {
  it("turns everything off with a single stream restart", async () => {
    const { queue, restarts, enabled } = fakeQueue(["nightcore", "bassboost_high", "8D"]);
    expect(activeEffects(queue)).toEqual(["nightcore", "bassboost", "8d"]);

    await clearEffects(queue);

    expect(enabled()).toEqual([]);
    expect(restarts).toHaveLength(1);
    await clearEffects(queue);
    expect(restarts).toHaveLength(1);
  });
});

describe("the effects that are on, as /effects list shows them", () => {
  it("names them as the command does, not as the audio library does", () => {
    const { queue } = fakeQueue(["earrape", "8D", "nightcore"]);

    expect(activeEffectLabels(queue)).toEqual([
      i18n.__("effects.distortion.name"),
      i18n.__("effects.8d.name"),
      i18n.__("effects.nightcore.name")
    ]);
    expect(activeEffectLabels(queue)).not.toContain("earrape");
  });

  it("says which bass boost level is on", () => {
    const { queue } = fakeQueue(["bassboost_low"]);

    expect(activeEffectLabels(queue)).toEqual([`${i18n.__("fleet.bus.bassBoostName")} (${i18n.__("effects.bassboost.level.low")})`]);
  });

  it("keeps the raw name of a filter no effect stands for", () => {
    expect(activeEffectLabels(fakeQueue(["phaser"]).queue)).toEqual(["phaser"]);
  });

  it("is empty when nothing is on", () => {
    expect(activeEffectLabels(fakeQueue().queue)).toEqual([]);
  });
});
