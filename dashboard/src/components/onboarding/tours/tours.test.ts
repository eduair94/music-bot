import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ASSISTANT_STEP, ASSISTANT_TARGET, TOUR_PAGES, TOURS } from "./tours";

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

// Pages whose tour is written. Task 9 fills the rest; until then an empty
// page is skipped, and this list keeps the filled ones from going vacuous.
const WRITTEN = ["servers"] as const;
const filled = TOUR_PAGES.filter((page) => TOURS[page].length > 0);

describe("tour registry", () => {
  it("lists every page once", () => {
    expect(new Set(TOUR_PAGES).size).toBe(TOUR_PAGES.length);
    expect(Object.keys(TOURS).sort()).toEqual([...TOUR_PAGES].sort());
  });

  it("has the written tours filled in", () => {
    for (const page of WRITTEN) expect(TOURS[page].length, page).toBeGreaterThan(0);
  });

  it("gives every filled page 3 to 6 steps", () => {
    for (const page of filled) {
      expect(TOURS[page].length, page).toBeGreaterThanOrEqual(3);
      expect(TOURS[page].length, page).toBeLessThanOrEqual(6);
    }
  });

  it("gives every step a non-empty title and body", () => {
    for (const page of filled) {
      for (const step of TOURS[page]) {
        expect(step.title.trim(), `${page} ${step.target}`).toBeTruthy();
        expect(step.body.trim(), `${page} ${step.target}`).toBeTruthy();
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
    expect(ASSISTANT_STEP.title).toBe("Still stuck? Ask the assistant");
  });
});
