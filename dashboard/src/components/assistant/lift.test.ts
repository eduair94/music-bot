import { describe, expect, it } from "vitest";
import { DEFAULT_LIFT, liftFor } from "./lift";

describe("liftFor", () => {
  it("is zero with no bars", () => {
    expect(liftFor([], 1280)).toBe(0);
  });

  it("clears a full-width bottom bar", () => {
    expect(liftFor([{ left: 0, right: 1280, height: 64.4, bottom: 0 }], 1280)).toBe(65);
  });

  it("counts the gap under a floating card", () => {
    // NPS card on a phone: 16px from the bottom, full width.
    expect(liftFor([{ left: 16, right: 374, height: 150, bottom: 16 }], 390)).toBe(166);
  });

  it("ignores a card on the far side of a wide screen", () => {
    // NPS card bottom-left on a desktop: nowhere near the bubble's column.
    expect(liftFor([{ left: 16, right: 400, height: 150, bottom: 16 }], 1280)).toBe(0);
  });

  it("still lifts when a left card reaches the panel's column on a narrow tablet", () => {
    expect(liftFor([{ left: 16, right: 400, height: 150, bottom: 16 }], 700)).toBe(166);
  });

  it("uses the default for a bar it cannot measure", () => {
    expect(liftFor([null], 1280)).toBe(DEFAULT_LIFT);
  });

  it("takes the tallest of several bars", () => {
    const bar = { left: 0, right: 390, height: 70, bottom: 0 };
    const card = { left: 16, right: 374, height: 220, bottom: 16 };
    expect(liftFor([bar, card], 390)).toBe(236);
  });
});
