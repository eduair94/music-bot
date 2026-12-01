import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { englishT } from "../strings";
import { ASSISTANT_STEP, ASSISTANT_TARGET, TOUR_PAGES, TOURS, type TourStep } from "./tours";

/** A step's English copy, as the popover shows it (`onboarding.tours.<target>`). */
const copy = (s: TourStep) => ({ target: s.target, title: englishT(`tours.${s.target}.title`), body: englishT(`tours.${s.target}.body`) });
const shown = (page: (typeof TOUR_PAGES)[number]) => TOURS[page].map(copy);

/** Every `data-tour="…"` literal in the dashboard's .tsx files. */
function dataTourLiterals(dir: string, found = new Set<string>()): Set<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) dataTourLiterals(path, found);
    else if (entry.name.endsWith(".tsx")) {
      for (const m of readFileSync(path, "utf8").matchAll(/data-tour="([^"]+)"/g)) found.add(m[1]);
    }
  }
  return found;
}

// Every page has a written tour; the list keeps the checks below from going
// vacuous if a page is ever emptied.
const WRITTEN = ["servers", "fleet", "player", "permissions", "settings", "activity"] as const;
const filled = TOUR_PAGES.filter((page) => TOURS[page].length > 0);

describe("tour registry", () => {
  it("lists every page once", () => {
    expect(new Set(TOUR_PAGES).size).toBe(TOUR_PAGES.length);
    expect(Object.keys(TOURS).sort()).toEqual([...TOUR_PAGES].sort());
  });

  it("has a tour for every page", () => {
    expect([...WRITTEN].sort()).toEqual([...TOUR_PAGES].sort());
    for (const page of WRITTEN) expect(TOURS[page].length, page).toBeGreaterThan(0);
    expect(filled).toEqual([...TOUR_PAGES]);
  });

  it("gives every filled page 3 to 6 steps", () => {
    for (const page of filled) {
      expect(TOURS[page].length, page).toBeGreaterThanOrEqual(3);
      expect(TOURS[page].length, page).toBeLessThanOrEqual(6);
    }
  });

  it("gives every step a non-empty title and body", () => {
    for (const page of filled) {
      for (const step of shown(page)) {
        expect(step.title.trim(), `${page} ${step.target}`).toBeTruthy();
        expect(step.body.trim(), `${page} ${step.target}`).toBeTruthy();
      }
    }
  });

  it("keeps each step to one plain sentence", () => {
    for (const page of filled) {
      for (const { target, body } of shown(page)) {
        // A sentence ends at . ! or ? before a capital or the end ("press the ? button" does not count).
        expect(body.match(/[.!?](\s+[A-Z]|$)/g)?.length, `${page} ${target}: ${body}`).toBe(1);
        expect(body.trim().length, `${page} ${target}`).toBeLessThanOrEqual(220);
      }
    }
  });

  it("ends every tour on the assistant handoff, and only there", () => {
    for (const page of filled) {
      const steps = TOURS[page];
      expect(steps.at(-1), page).toBe(ASSISTANT_STEP);
      expect(steps.slice(0, -1).some((s) => s.target === ASSISTANT_TARGET), page).toBe(false);
    }
  });

  it("names page targets <page>.<id>, each once", () => {
    for (const page of filled) {
      const targets = TOURS[page].slice(0, -1).map((s) => s.target);
      expect(new Set(targets).size, page).toBe(targets.length);
      for (const target of targets) expect(target, page).toMatch(new RegExp(`^${page}\\.[a-z][\\w-]*$`));
    }
  });

  it("points every step at a data-tour attribute that exists in the code", () => {
    const literals = dataTourLiterals(fileURLToPath(new URL("../../../", import.meta.url)));
    for (const page of filled) for (const { target } of TOURS[page]) expect(literals.has(target), `${page}: ${target}`).toBe(true);
  });

  it("offers the assistant on the handoff step", () => {
    expect(copy(ASSISTANT_STEP).title).toBe("Still stuck? Ask the assistant");
  });

  it("names the replay button on the handoff step instead of a key to press", () => {
    expect(copy(ASSISTANT_STEP).body).toMatch(/\? button at the top/);
    expect(copy(ASSISTANT_STEP).body).not.toMatch(/press \?/i);
  });

  it("keeps two page steps that can show at 400 px and at desktop width", () => {
    // Targets that exist in only one layout (the other layout's copy is hidden, so the engine skips it).
    const WIDE_ONLY = ["fleet.stages", "fleet.now", "fleet.set", "settings.nav"];
    const NARROW_ONLY = ["fleet.rows", "settings.chips"];
    for (const page of filled) {
      const pageSteps = TOURS[page].slice(0, -1).map((s) => s.target);
      expect(pageSteps.filter((t) => !WIDE_ONLY.includes(t)).length, `${page} narrow`).toBeGreaterThanOrEqual(2);
      expect(pageSteps.filter((t) => !NARROW_ONLY.includes(t)).length, `${page} wide`).toBeGreaterThanOrEqual(2);
    }
  });

  it("teaches the Fleet bill: stages are bots, the red NOW line, a block is a song, adding a bot", () => {
    const text = shown("fleet").map((s) => `${s.title} ${s.body}`).join(" ").toLowerCase();
    expect(text).toMatch(/stage/);
    expect(text).toMatch(/bot/);
    expect(text).toMatch(/red line/);
    expect(text).toMatch(/right now|this moment/);
    expect(text).toMatch(/block/);
    expect(text).toMatch(/song/);
    expect(text).toMatch(/add/);
  });

  it("explains the word 'bill' (the page says \"Add to the bill\") in the first step at either width", () => {
    // fleet.stages opens the tour at desktop width, fleet.rows at 400 px.
    for (const target of ["fleet.stages", "fleet.rows"]) {
      const step = shown("fleet").find((s) => s.target === target)!;
      expect(step.body, target).toMatch(/\bbill\b/i);
    }
  });

  it("never calls a block a 'set', a word the page doesn't show", () => {
    const text = shown("fleet").map((s) => `${s.title} ${s.body}`).join(" ").toLowerCase();
    expect(text).not.toMatch(/\bcalls a set\b|\ba set\b/);
  });
});
