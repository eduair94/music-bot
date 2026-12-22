import { describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES, MAX_IMAGE_CHARS, readImage, sniffImage } from "./images";

const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const b64 = (text: string) => btoa(text);
const PNG = "\x89PNG\r\n\x1a\n";
const JPEG = "\xff\xd8\xff\xe0";

describe("sniffImage", () => {
  it("knows the four types by their first bytes", () => {
    expect(sniffImage(bytes(`${JPEG}....`))).toBe("image/jpeg");
    expect(sniffImage(bytes(`${PNG}....`))).toBe("image/png");
    expect(sniffImage(bytes("GIF89a...."))).toBe("image/gif");
    expect(sniffImage(bytes("RIFF\x10\0\0\0WEBPVP8 "))).toBe("image/webp");
  });

  it("knows nothing else: not SVG, HTML, HEIC, PDF, a RIFF sound or nothing at all", () => {
    for (const other of ["", "\xff\xd8", '<svg xmlns="http://www.w3.org/2000/svg">', "<!doctype html>", "\0\0\0\x18ftypheic", "%PDF-1.7", "RIFF\x10\0\0\0WAVEfmt ", ` ${PNG}`]) {
      expect(sniffImage(bytes(other)), other).toBeNull();
    }
  });
});

describe("readImage", () => {
  it("names the type from the bytes and keeps the data as sent", () => {
    const data = b64(`${PNG}rest of the file, long enough`);
    expect(readImage(data)).toEqual({ type: "image/png", data });
  });

  it("refuses what is not an image, not base64 or not a string", () => {
    for (const bad of [b64("<svg onload=alert(1)></svg>"), `data:image/png;base64,${b64(PNG)}`, `${b64(`${JPEG}abcdef`)}\n`, "not base64!", "abc", "", null, 7, { $gt: "" }]) expect(readImage(bad)).toBeNull();
  });

  it("takes the largest image allowed and nothing over it", () => {
    const largest = b64(JPEG.padEnd(MAX_IMAGE_BYTES, "x"));
    expect(largest.length).toBeLessThanOrEqual(MAX_IMAGE_CHARS);
    expect(readImage(largest)?.type).toBe("image/jpeg");
    expect(readImage(b64(JPEG.padEnd(MAX_IMAGE_BYTES + 3, "x")))).toBeNull();
  });
});
