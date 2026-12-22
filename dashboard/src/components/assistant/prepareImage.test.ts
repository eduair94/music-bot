import { describe, expect, it } from "vitest";
import { fitWithin, prepareImage } from "./prepareImage";

describe("fitWithin", () => {
  it("shrinks to the long side, keeps the shape and never enlarges", () => {
    expect(fitWithin(4032, 3024, 1568)).toEqual({ w: 1568, h: 1176 });
    expect(fitWithin(3024, 4032, 1568)).toEqual({ w: 1176, h: 1568 });
    expect(fitWithin(800, 600, 1568)).toEqual({ w: 800, h: 600 });
    expect(fitWithin(20_000, 3, 1568)).toEqual({ w: 1568, h: 1 });
  });
});

describe("prepareImage", () => {
  it("refuses by content, not by name or declared type, before opening anything", async () => {
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'], "photo.png", { type: "image/png" });
    await expect(prepareImage(svg)).rejects.toMatchObject({ problem: "type" });
    await expect(prepareImage(new File([], "empty.jpg", { type: "image/jpeg" }))).rejects.toMatchObject({ problem: "type" });
    const huge = new File([new Uint8Array([0xff, 0xd8, 0xff]), new Uint8Array(20 * 1024 * 1024)], "huge.jpg");
    await expect(prepareImage(huge)).rejects.toMatchObject({ problem: "size" });
  });
});
