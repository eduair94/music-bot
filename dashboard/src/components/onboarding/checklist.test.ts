import { describe, expect, it } from "vitest";
import {
  CHECKLIST_HIDDEN_KEY,
  anyStagePlaying,
  checklistComplete,
  checklistSteps,
  fleetTourEnded,
  hideChecklist,
  isChecklistHidden,
  promptState,
  type ChecklistInput,
  type ChecklistStorage,
} from "./checklist";

const fresh: ChecklistInput = { setUp: false, songsPlayed: 0, playingNow: false, tourDone: false, hasFleetInvites: false, canApply: true };
const allDone: ChecklistInput = { setUp: true, songsPlayed: 12, playingNow: false, tourDone: true, hasFleetInvites: false, canApply: true };

/** An in-memory localStorage. */
function memory(initial: Record<string, string> = {}): ChecklistStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

/** Storage that throws on every call (blocked site data, some private modes). */
const throwing: ChecklistStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

/** Storage that reads fine but refuses every write (Safari private mode, full quota). */
function readOnly(initial: Record<string, string> = {}): ChecklistStorage {
  const store = memory(initial);
  return {
    getItem: store.getItem,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: store.removeItem,
  };
}

describe("checklistSteps", () => {
  it("on a fresh server, only 'Bypass added' is done", () => {
    const steps = checklistSteps(fresh);
    expect(steps.map((s) => s.id)).toEqual(["added", "setup", "firstSong", "tour"]);
    expect(steps.find((s) => s.id === "added")?.done).toBe(true);
    for (const s of steps.filter((s) => s.id !== "added")) expect(s.done, s.id).toBe(false);
    for (const s of steps) expect(s.optional, s.id).toBe(false);
  });

  it("shows the optional 'add more bots' step only when fleet invites exist", () => {
    expect(checklistSteps(fresh).some((s) => s.id === "fleet")).toBe(false);
    const steps = checklistSteps({ ...fresh, hasFleetInvites: true });
    const fleet = steps.find((s) => s.id === "fleet");
    expect(fleet).toEqual({ id: "fleet", done: false, optional: true });
    expect(steps.at(-1)?.id).toBe("fleet");
  });

  it("marks each step done from its own input", () => {
    expect(checklistSteps({ ...fresh, setUp: true }).find((s) => s.id === "setup")?.done).toBe(true);
    expect(checklistSteps({ ...fresh, songsPlayed: 1 }).find((s) => s.id === "firstSong")?.done).toBe(true);
    expect(checklistSteps({ ...fresh, tourDone: true }).find((s) => s.id === "tour")?.done).toBe(true);
  });

  it("ticks 'Play your first song' while a song is playing, before the stored counter catches up", () => {
    const firstSong = (input: ChecklistInput) => checklistSteps(input).find((s) => s.id === "firstSong")?.done;
    expect(firstSong({ ...fresh, playingNow: true })).toBe(true);
    expect(firstSong({ ...fresh, songsPlayed: Number.NaN, playingNow: true })).toBe(true);
    expect(firstSong({ ...fresh, playingNow: false })).toBe(false);
  });

  it("does not count a missing or broken song counter as a song played", () => {
    expect(checklistSteps({ ...fresh, songsPlayed: Number.NaN }).find((s) => s.id === "firstSong")?.done).toBe(false);
    expect(checklistSteps({ ...fresh, songsPlayed: -1 }).find((s) => s.id === "firstSong")?.done).toBe(false);
  });

  it("with everything done, every step is done and the card counts as complete", () => {
    const steps = checklistSteps(allDone);
    expect(steps.length).toBeGreaterThan(0);
    for (const s of steps) expect(s.done, s.id).toBe(true);
    expect(checklistComplete(steps)).toBe(true);
  });

  it("an undone optional step never holds the card up", () => {
    expect(checklistComplete(checklistSteps({ ...allDone, hasFleetInvites: true }))).toBe(true);
    expect(checklistComplete(checklistSteps({ ...fresh, hasFleetInvites: true }))).toBe(false);
    expect(checklistComplete(checklistSteps(fresh))).toBe(false);
  });

  it("returns no steps for members who cannot apply setup (they get the /play hint)", () => {
    expect(checklistSteps({ ...fresh, canApply: false })).toEqual([]);
    expect(checklistSteps({ ...allDone, hasFleetInvites: true, canApply: false })).toEqual([]);
    expect(checklistComplete([])).toBe(false);
  });
});

describe("anyStagePlaying (a live song on any stage, from the Fleet page's live data)", () => {
  const stage = (playback: { currentTrack?: unknown } | null) => ({ playback });

  it("is true when any stage has a current track", () => {
    expect(anyStagePlaying([stage(null), stage({ currentTrack: { title: "Song" } })])).toBe(true);
  });

  it("is false with no stages, no playback, or playback without a track", () => {
    expect(anyStagePlaying(undefined)).toBe(false);
    expect(anyStagePlaying(null)).toBe(false);
    expect(anyStagePlaying([])).toBe(false);
    expect(anyStagePlaying([stage(null), stage({}), stage({ currentTrack: undefined })])).toBe(false);
  });
});

describe("hidden state", () => {
  const G = "222222222222222222";
  const OTHER = "333333333333333333";

  it("is not hidden by default", () => {
    expect(isChecklistHidden(G, memory())).toBe(false);
  });

  it("remembers a hide per server in bypass_checklist_hidden_v1", () => {
    const storage = memory();
    expect(hideChecklist(G, storage)).toBe(true);
    expect(isChecklistHidden(G, storage)).toBe(true);
    expect(isChecklistHidden(OTHER, storage)).toBe(false);
    expect(JSON.parse(storage.data[CHECKLIST_HIDDEN_KEY])).toEqual({ [G]: "hidden" });
  });

  it("keeps other servers' entries when hiding another one", () => {
    const storage = memory({ [CHECKLIST_HIDDEN_KEY]: JSON.stringify({ [OTHER]: "hidden" }) });
    hideChecklist(G, storage);
    expect(isChecklistHidden(OTHER, storage)).toBe(true);
    expect(isChecklistHidden(G, storage)).toBe(true);
  });

  it("keeps the Settings banner apart from the checklist", () => {
    const storage = memory();
    hideChecklist(G, storage, "settings");
    expect(isChecklistHidden(G, storage, "settings")).toBe(true);
    expect(isChecklistHidden(G, storage)).toBe(false);
  });

  it("shows the card when storage is missing, throws or holds garbage", () => {
    expect(isChecklistHidden(G, null)).toBe(false);
    expect(isChecklistHidden(G, throwing)).toBe(false);
    expect(isChecklistHidden(G, memory({ [CHECKLIST_HIDDEN_KEY]: "{not json" }))).toBe(false);
    expect(isChecklistHidden(G, memory({ [CHECKLIST_HIDDEN_KEY]: JSON.stringify([G]) }))).toBe(false);
  });

  it("says so when a hide cannot be saved, and starts over from garbage", () => {
    expect(hideChecklist(G, null)).toBe(false);
    expect(hideChecklist(G, throwing)).toBe(false);
    const storage = memory({ [CHECKLIST_HIDDEN_KEY]: "{not json" });
    expect(hideChecklist(G, storage)).toBe(true);
    expect(isChecklistHidden(G, storage)).toBe(true);
  });
});

describe("promptState (whether the checklist card and the Settings banner may render)", () => {
  const G = "222222222222222222";

  it("shows them when storage works and nothing was dismissed", () => {
    expect(promptState(G, memory())).toBe("shown");
    expect(promptState(G, memory(), "settings")).toBe("shown");
  });

  it("keeps a dismissed prompt hidden, each surface on its own", () => {
    const storage = memory();
    hideChecklist(G, storage);
    expect(promptState(G, storage)).toBe("hidden");
    expect(promptState(G, storage, "settings")).toBe("shown");
  });

  it("renders neither when storage is missing, throws or cannot be written (a dismissal would not stick)", () => {
    for (const storage of [null, throwing, readOnly()]) {
      expect(promptState(G, storage)).toBe("unavailable");
      expect(promptState(G, storage, "settings")).toBe("unavailable");
    }
  });

  it("leaves nothing behind when it probes", () => {
    const storage = memory();
    promptState(G, storage);
    expect(Object.keys(storage.data)).toEqual([]);
  });
});

describe("fleetTourEnded (the bypass:tour-done event)", () => {
  it("ticks the tour step when the Fleet tour ends, even if storage can't be read back", () => {
    expect(fleetTourEnded({ page: "fleet" })).toBe(true);
    const tourDone = fleetTourEnded({ page: "fleet" });
    expect(checklistSteps({ ...fresh, tourDone }).find((s) => s.id === "tour")?.done).toBe(true);
  });

  it("ignores other pages' tours and malformed details", () => {
    expect(fleetTourEnded({ page: "player" })).toBe(false);
    expect(fleetTourEnded(null)).toBe(false);
    expect(fleetTourEnded("fleet")).toBe(false);
    expect(fleetTourEnded(undefined)).toBe(false);
  });
});
