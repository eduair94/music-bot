import { describe, expect, it } from "vitest";
import { initWizard, progressOf, setupInput, stepsFor, wizardReducer, type WizardAction, type WizardState } from "./wizardState";

const ctx = { recommendedPreset: "community" as const, currentLanguage: "de", currentDjRoleId: "dj-role" };

function run(state: WizardState, ...actions: WizardAction[]): WizardState {
  return actions.reduce(wizardReducer, state);
}

describe("initWizard", () => {
  it("starts on the preset step with the recommended preset, the current language and the text channels kept", () => {
    const s = initWizard(ctx);
    expect(s.step).toBe("preset");
    expect(s.choice).toEqual({ preset: "community", djRoleId: "dj-role", language: "de", textChannel: "keep" });
  });

  it("preselects no DJ role when the server has none", () => {
    expect(initWizard({ ...ctx, currentDjRoleId: null }).choice.djRoleId).toBeNull();
  });
});

describe("wizardReducer", () => {
  it("skips the role step for Friends", () => {
    const s = run(initWizard(ctx), { type: "setPreset", preset: "friends" }, { type: "next" });
    expect(s.step).toBe("language");
    expect(stepsFor("friends")).toEqual(["preset", "language", "channel", "summary"]);
  });

  it("asks for a DJ role for Community and DJs only", () => {
    expect(run(initWizard(ctx), { type: "next" }).step).toBe("role");
    expect(run(initWizard(ctx), { type: "setPreset", preset: "djs" }, { type: "next" }).step).toBe("role");
    expect(stepsFor("djs")).toEqual(["preset", "role", "language", "channel", "summary"]);
  });

  it("walks the full path to the summary", () => {
    const s = run(initWizard(ctx), { type: "next" }, { type: "next" }, { type: "next" }, { type: "next" });
    expect(s.step).toBe("summary");
  });

  it("useRecommended lands on the summary with the recommended preset, the current language and textChannel keep", () => {
    const s = run(
      initWizard(ctx),
      { type: "setPreset", preset: "djs" },
      { type: "setTextChannel", textChannel: "any" },
      { type: "useRecommended" },
    );
    expect(s.step).toBe("summary");
    expect(s.choice).toEqual({ preset: "community", djRoleId: null, language: "de", textChannel: "keep" });
  });

  it("back from the summary returns to the preset step after useRecommended", () => {
    const s = run(initWizard(ctx), { type: "useRecommended" }, { type: "back" });
    expect(s.step).toBe("preset");
  });

  it("back from the summary returns to the last visited step", () => {
    const full = run(initWizard(ctx), { type: "next" }, { type: "next" }, { type: "next" }, { type: "next" });
    expect(wizardReducer(full, { type: "back" }).step).toBe("channel");
    expect(run(full, { type: "back" }, { type: "back" }).step).toBe("language");
    expect(run(full, { type: "back" }, { type: "back" }, { type: "back" }).step).toBe("role");
    expect(run(full, { type: "back" }, { type: "back" }, { type: "back" }, { type: "back" }).step).toBe("preset");
  });

  it("keeps the choices made when going back", () => {
    const s = run(
      initWizard(ctx),
      { type: "next" },
      { type: "setRole", roleId: "other-role" },
      { type: "next" },
      { type: "setLanguage", language: "fr" },
      { type: "back" },
    );
    expect(s.step).toBe("role");
    expect(s.choice).toMatchObject({ djRoleId: "other-role", language: "fr" });
  });

  it("back on the first step stays there", () => {
    expect(wizardReducer(initWizard(ctx), { type: "back" }).step).toBe("preset");
  });

  it("Use Friends instead switches the preset and stays on the summary; back then skips the role step", () => {
    const full = run(initWizard(ctx), { type: "next" }, { type: "next" }, { type: "next" }, { type: "next" });
    const friends = wizardReducer(full, { type: "useFriends" });
    expect(friends.step).toBe("summary");
    expect(friends.choice.preset).toBe("friends");
    expect(run(friends, { type: "back" }, { type: "back" }, { type: "back" }).step).toBe("preset");
  });

  it("an edit from the summary (Pick a DJ role) returns to the summary on next or back", () => {
    const summary = run(initWizard({ ...ctx, currentDjRoleId: null }), { type: "useRecommended" });
    const role = wizardReducer(summary, { type: "edit", step: "role" });
    expect(role.step).toBe("role");
    const picked = wizardReducer(role, { type: "setRole", roleId: "dj-2" });
    const next = wizardReducer(picked, { type: "next" });
    expect(next.step).toBe("summary");
    expect(next.choice.djRoleId).toBe("dj-2");
    expect(wizardReducer(role, { type: "back" }).step).toBe("summary");
    // Back from that summary still returns to where the walk came from.
    expect(wizardReducer(next, { type: "back" }).step).toBe("preset");
  });

  it("applied moves to done, and restart begins again on the preset step", () => {
    const done = run(initWizard(ctx), { type: "useRecommended" }, { type: "applied" });
    expect(done.step).toBe("done");
    expect(wizardReducer(done, { type: "back" }).step).toBe("done");
    const again = wizardReducer(done, { type: "restart" });
    expect(again).toEqual(initWizard(ctx));
  });

  it("restart with a fresh context replaces the recommendation, language and DJ role and preselects them on the preset step", () => {
    // The last setup (Community, a DJ role, Spanish) was undone: the server now recommends Friends, auto, no DJ role.
    const stale = { recommendedPreset: "community" as const, currentLanguage: "es", currentDjRoleId: "removed-role" };
    const fresh = { recommendedPreset: "friends" as const, currentLanguage: "auto", currentDjRoleId: null };
    const midWalk = run(initWizard(stale), { type: "setPreset", preset: "djs" }, { type: "next" }, { type: "next" });
    const done = run(initWizard(stale), { type: "useRecommended" }, { type: "applied" });

    for (const before of [initWizard(stale), midWalk, done]) {
      const s = wizardReducer(before, { type: "restart", ctx: fresh });
      expect(s.step).toBe("preset");
      expect(s.ctx).toEqual(fresh);
      expect(s.choice).toEqual({ preset: "friends", djRoleId: null, language: "auto", textChannel: "keep" });
      expect(s.history).toEqual([]);
      expect(s.returnTo).toBeNull();
      // "Use recommended and finish" now sends the fresh values, not the undone setup's.
      expect(wizardReducer(s, { type: "useRecommended" }).choice).toEqual({ preset: "friends", djRoleId: null, language: "auto", textChannel: "keep" });
    }
  });

  it("next does nothing on the summary", () => {
    const s = run(initWizard(ctx), { type: "useRecommended" });
    expect(wizardReducer(s, { type: "next" })).toBe(s);
  });
});

describe("setupInput", () => {
  it("sends the choices as the POST body", () => {
    const s = run(initWizard(ctx), { type: "next" }, { type: "setRole", roleId: "r2" }, { type: "setTextChannel", textChannel: "c1" });
    expect(setupInput(s)).toEqual({ preset: "community", djRoleId: "r2", language: "de", textChannel: "c1" });
  });

  it("drops the DJ role for Friends, whose role step was skipped", () => {
    const s = run(initWizard(ctx), { type: "setPreset", preset: "friends" });
    expect(setupInput(s).djRoleId).toBeNull();
  });
});

describe("progressOf", () => {
  it("counts the steps of the chosen preset", () => {
    expect(progressOf(initWizard(ctx))).toEqual({ index: 0, total: 5 });
    const friends = run(initWizard(ctx), { type: "setPreset", preset: "friends" }, { type: "next" });
    expect(progressOf(friends)).toEqual({ index: 1, total: 4 });
  });
});
