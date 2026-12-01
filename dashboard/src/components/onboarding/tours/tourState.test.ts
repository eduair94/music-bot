import { describe, expect, it } from "vitest";
import {
  TOURS_KEY,
  filterVisibleSteps,
  finishTour,
  isDialogOpen,
  markDone,
  playableSteps,
  readTours,
  shouldAutoStart,
  tourOutcome,
  type TourDoc,
  type TourStorage,
} from "./tourState";
import { ASSISTANT_STEP, type TourStep } from "./tours";

/** localStorage stand-in: a Map behind the three methods the tour state uses. */
function memoryStorage(initial: Record<string, string> = {}): TourStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  };
}

/** Private mode / blocked site data: every access throws. */
const throwingStorage: TourStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("SecurityError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

/** Old Safari private mode: reads work, every write throws QuotaExceededError. */
function readOnlyStorage(): TourStorage {
  const s = memoryStorage();
  return {
    ...s,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
}

const ready = { dataReady: true, dialogOpen: false };

describe("tourOutcome (how a tour ended: driver.js's destroy reason)", () => {
  it("completes only with the last step's Done", () => {
    expect(tourOutcome("done")).toBe("complete");
  });

  it("counts Esc, the close button, a click outside, a replaced tour and the page going away as a skip", () => {
    for (const reason of ["escape", "close", "overlay", "replaced", "api", undefined]) {
      expect(tourOutcome(reason), String(reason)).toBe("skip");
    }
  });

  it("keeps what a tour button chose (Skip tour, Ask the assistant), whatever driver.js reports", () => {
    expect(tourOutcome("api", "complete")).toBe("complete");
    expect(tourOutcome("done", "skip")).toBe("skip");
    expect(tourOutcome("escape", "skip")).toBe("skip");
  });
});

describe("finishTour (every ending)", () => {
  it("marks the page done for a skip (Esc) as well as for a completion, and names the analytics event", () => {
    const storage = memoryStorage();
    expect(finishTour("fleet", tourOutcome("escape"), storage)).toEqual({ event: "tour_skip", saved: true });
    expect(readTours(storage)).toEqual({ fleet: "done" });

    expect(finishTour("player", tourOutcome("done"), storage)).toEqual({ event: "tour_complete", saved: true });
    expect(readTours(storage)).toEqual({ fleet: "done", player: "done" });

    // Done for good: it never starts on its own again.
    expect(shouldAutoStart("fleet", { storage, ...ready })).toBe(false);
  });

  it("still ends cleanly when storage is missing or throws (nothing saved)", () => {
    expect(finishTour("fleet", "skip", throwingStorage)).toEqual({ event: "tour_skip", saved: false });
    expect(finishTour("fleet", "complete", null)).toEqual({ event: "tour_complete", saved: false });
  });
});

describe("readTours", () => {
  it("is null when storage throws", () => {
    expect(readTours(throwingStorage)).toBeNull();
  });

  it("is null when there is no storage at all", () => {
    expect(readTours(null)).toBeNull();
  });

  it("is empty on a first visit and after garbage", () => {
    expect(readTours(memoryStorage())).toEqual({});
    expect(readTours(memoryStorage({ [TOURS_KEY]: "{not json" }))).toEqual({});
    expect(readTours(memoryStorage({ [TOURS_KEY]: "[1,2]" }))).toEqual({});
  });

  it("keeps only known pages marked done", () => {
    const s = memoryStorage({ [TOURS_KEY]: JSON.stringify({ servers: "done", fleet: "nope", bogus: "done" }) });
    expect(readTours(s)).toEqual({ servers: "done" });
  });
});

describe("markDone", () => {
  it("records the page and keeps the others", () => {
    const s = memoryStorage({ [TOURS_KEY]: JSON.stringify({ fleet: "done" }) });
    expect(markDone("servers", s)).toBe(true);
    expect(readTours(s)).toEqual({ fleet: "done", servers: "done" });
  });

  it("reports failure instead of throwing when storage throws", () => {
    expect(markDone("servers", throwingStorage)).toBe(false);
    expect(markDone("servers", readOnlyStorage())).toBe(false);
  });
});

describe("shouldAutoStart", () => {
  it("is false when storage throws", () => {
    expect(shouldAutoStart("servers", { storage: throwingStorage, ...ready })).toBe(false);
  });

  it("is false when storage is missing", () => {
    expect(shouldAutoStart("servers", { storage: null, ...ready })).toBe(false);
  });

  it("is false when storage reads but cannot save, so it can never loop", () => {
    expect(shouldAutoStart("servers", { storage: readOnlyStorage(), ...ready })).toBe(false);
  });

  it("is false while the page's data is still loading", () => {
    expect(shouldAutoStart("servers", { storage: memoryStorage(), dataReady: false, dialogOpen: false })).toBe(false);
  });

  it("is false while a dialog is open", () => {
    expect(shouldAutoStart("servers", { storage: memoryStorage(), dataReady: true, dialogOpen: true })).toBe(false);
  });

  it("is false after markDone", () => {
    const s = memoryStorage();
    markDone("servers", s);
    expect(shouldAutoStart("servers", { storage: s, ...ready })).toBe(false);
  });

  it("is true on a first visit with the data ready", () => {
    expect(shouldAutoStart("servers", { storage: memoryStorage(), ...ready })).toBe(true);
  });

  it("only counts the page itself as done", () => {
    const s = memoryStorage();
    markDone("fleet", s);
    expect(shouldAutoStart("servers", { storage: s, ...ready })).toBe(true);
  });

  it("leaves no probe key behind", () => {
    const s = memoryStorage();
    shouldAutoStart("servers", { storage: s, ...ready });
    expect([...s.data.keys()].filter((k) => k !== TOURS_KEY)).toEqual([]);
  });
});

/** A document whose `[data-tour="…"]` lookups return boxes of the given sizes. */
function fakeDoc(boxes: Record<string, [number, number]>): TourDoc {
  return {
    querySelector: (selector: string) => {
      const m = selector.match(/^\[data-tour="([^"]+)"\]$/);
      const box = m ? boxes[m[1]] : undefined;
      return box ? { getBoundingClientRect: () => ({ width: box[0], height: box[1] }) } : null;
    },
  };
}

const step = (target: string): TourStep => ({ target, title: `T ${target}`, body: `B ${target}` });

describe("filterVisibleSteps", () => {
  it("keeps steps whose target is on the page with a size", () => {
    const steps = [step("x.a"), step("x.b")];
    expect(filterVisibleSteps(steps, fakeDoc({ "x.a": [10, 10], "x.b": [200, 40] }))).toEqual(steps);
  });

  it("drops missing targets", () => {
    expect(filterVisibleSteps([step("x.a"), step("x.b")], fakeDoc({ "x.b": [10, 10] }))).toEqual([step("x.b")]);
  });

  it("drops zero-size targets (hidden at this width)", () => {
    const doc = fakeDoc({ "x.a": [0, 0], "x.b": [120, 0], "x.c": [5, 5] });
    expect(filterVisibleSteps([step("x.a"), step("x.b"), step("x.c")], doc)).toEqual([step("x.c")]);
  });
});

describe("playableSteps", () => {
  const tour = [step("x.a"), step("x.b"), ASSISTANT_STEP];

  it("skips hidden steps and always ends on the assistant handoff", () => {
    expect(playableSteps(tour, fakeDoc({ "x.b": [10, 10] }))).toEqual([step("x.b"), ASSISTANT_STEP]);
  });

  it("keeps the handoff even when the assistant bubble is not on the page", () => {
    expect(playableSteps(tour, fakeDoc({ "x.a": [10, 10], "x.b": [10, 10] }))).toEqual(tour);
  });

  it("is empty when every page target is missing, so the tour does not start", () => {
    expect(playableSteps(tour, fakeDoc({ [ASSISTANT_STEP.target]: [48, 48] }))).toEqual([]);
  });

  it("is empty for a page without a tour", () => {
    expect(playableSteps([], fakeDoc({}))).toEqual([]);
  });
});

interface FakeDialog {
  attrs?: Record<string, string>;
  classes?: string[];
  hidden?: boolean;
  rects?: number;
}

/** A document whose dialog query returns the given elements. */
function dialogDoc(...dialogs: FakeDialog[]) {
  return {
    querySelectorAll: () =>
      dialogs.map((d) => ({
        getAttribute: (name: string) => d.attrs?.[name] ?? null,
        classList: { contains: (c: string) => (d.classes ?? []).includes(c) },
        closest: (sel: string) => (sel === "[hidden]" && d.hidden ? {} : null),
        getClientRects: () => ({ length: d.rects ?? 1 }),
      })),
  } as unknown as Parameters<typeof isDialogOpen>[0];
}

describe("isDialogOpen", () => {
  it("is false with no dialogs", () => {
    expect(isDialogOpen(dialogDoc())).toBe(false);
  });

  it("sees a visible modal or the assistant panel", () => {
    expect(isDialogOpen(dialogDoc({ attrs: { role: "dialog", "aria-modal": "true" } }))).toBe(true);
    expect(isDialogOpen(dialogDoc({ attrs: { role: "dialog" } }))).toBe(true);
  });

  it("ignores closed panels, non-modal banners and the tour's own popover", () => {
    expect(isDialogOpen(dialogDoc({ attrs: { role: "dialog" }, hidden: true }))).toBe(false);
    expect(isDialogOpen(dialogDoc({ attrs: { role: "dialog" }, rects: 0 }))).toBe(false);
    expect(isDialogOpen(dialogDoc({ attrs: { role: "dialog", "aria-modal": "false" } }))).toBe(false);
    expect(isDialogOpen(dialogDoc({ attrs: { role: "dialog" }, classes: ["driver-popover"] }))).toBe(false);
  });
});
