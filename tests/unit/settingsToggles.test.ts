import { describe, expect, it } from "vitest";
import { applyCommandToggle, PROTECTED_COMMANDS } from "../../commands/settings/commandsHandler";
import { disabledAfterPick } from "../../commands/settings/modulesHandler";

const known = ["play", "skip", "settings", "help", "setup", "lyrics"];

describe("/settings commands", () => {
  it("turns one command off, then back on", () => {
    const off = applyCommandToggle([], { kind: "disable", name: "lyrics" }, known);
    expect(off).toEqual({ ok: true, disabled: ["lyrics"], changed: 1 });
    expect(applyCommandToggle(["lyrics"], { kind: "enable", name: "lyrics" }, known)).toEqual({ ok: true, disabled: [], changed: 1 });
  });

  it("never turns off the commands needed to undo it or get help", () => {
    for (const name of PROTECTED_COMMANDS) {
      expect(applyCommandToggle([], { kind: "disable", name }, known)).toEqual({ ok: false, reason: "protected" });
    }
  });

  it("refuses unknown commands and no-op toggles", () => {
    expect(applyCommandToggle([], { kind: "disable", name: "nope" }, known)).toEqual({ ok: false, reason: "unknown" });
    expect(applyCommandToggle(["skip"], { kind: "disable", name: "skip" }, known)).toEqual({ ok: false, reason: "alreadyOff" });
    expect(applyCommandToggle([], { kind: "enable", name: "skip" }, known)).toEqual({ ok: false, reason: "alreadyOn" });
  });

  it("turns everything but the protected commands off, and counts only new ones", () => {
    const outcome = applyCommandToggle(["skip"], { kind: "disableAll" }, known);
    expect(outcome).toEqual({ ok: true, disabled: ["play", "skip", "lyrics"], changed: 2 });
  });

  it("turns everything back on", () => {
    expect(applyCommandToggle(["play", "skip"], { kind: "enableAll" }, known)).toEqual({ ok: true, disabled: [], changed: 2 });
  });
});

describe("/settings modules", () => {
  it("disables every module that was not picked", () => {
    expect(disabledAfterPick(["economy", "moderation", "tickets"], ["moderation"])).toEqual(["economy", "tickets"]);
    expect(disabledAfterPick(["economy"], [])).toEqual(["economy"]);
    expect(disabledAfterPick(["economy"], ["economy"])).toEqual([]);
  });
});
