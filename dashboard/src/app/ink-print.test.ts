import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule with `selector` among its selectors. */
function rule(selector: string): Record<string, string> {
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(",").some((s) => s.trim() === selector)) continue;
    return Object.fromEntries(body.split(";").filter((d) => d.includes(":")).map((d) => d.split(":").map((part) => part.trim())));
  }
  return {};
}

describe("inked bill titles", () => {
  // The mask cuts what leaves the box: Japanese, Chinese and Arabic titles lost their top edge.
  it.each([".site .bill.ink-print", ".site .bill .ink-print"])("%s has room for tall letters, and moves nothing", (selector) => {
    const { "padding-block": room, "margin-block": back } = rule(selector);
    expect(parseFloat(room)).toBeGreaterThanOrEqual(0.15);
    expect(back).toBe(`-${room}`);
  });
});
