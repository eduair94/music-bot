/**
 * Images a visitor attaches to a question: the limits both sides apply, and
 * the check of what an image really is. The browser shrinks each one before
 * it is sent (components/assistant/prepareImage.ts); the server trusts none of
 * that and reads the first bytes itself. A saved chat holds only `ImageRef`s:
 * the picture stays in the browser it was sent from (imageBox.ts) and is never
 * stored on the server. Pure: no DOM, no Node, no imports.
 */

/** Longest side, in pixels: what the model reads at full detail. */
export const MAX_IMAGE_SIDE = 1568;
/** One image as it is sent (a 1568 px JPEG photo is ~300 KB). */
export const MAX_IMAGE_BYTES = 500_000;
export const MAX_IMAGES_PER_MESSAGE = 3;
/** The newest images of the conversation go with each question; older ones are only mentioned. An image costs about as much as a question. */
export const MAX_IMAGES_PER_REQUEST = 4;

/** What the Messages API reads. No SVG: it is a document that can run code. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

/** An image in a saved question: which one, and its size so the page can keep its place. */
export interface ImageRef {
  id: string;
  w: number;
  h: number;
}

/** An image on its way to the model. */
export interface ChatImage {
  type: ImageType;
  /** base64 */
  data: string;
}

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** The image type its first bytes say it is, whatever its name or declared type; null for anything else. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(bytes, 0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  return null;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Longest base64 text of an allowed image. */
export const MAX_IMAGE_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;

/** One image from a request body, or null when it is too large, not base64 or not one of the four types. */
export function readImage(data: unknown): ChatImage | null {
  if (typeof data !== "string" || data.length > MAX_IMAGE_CHARS || data.length % 4 !== 0 || !BASE64.test(data)) return null;
  const head = atob(data.slice(0, 24));
  const type = sniffImage(Uint8Array.from(head, (c) => c.charCodeAt(0)));
  return type ? { type, data } : null;
}
