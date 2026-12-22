/**
 * Turns the file a visitor picked, pasted or dropped into what is sent and
 * kept: a JPEG of at most 1568 px on its long side and 500 KB. Drawing it on a
 * canvas is also what leaves its metadata behind (camera, date, GPS position).
 * The page never shows the original file, only this copy.
 */

import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGE_SIDE, sniffImage } from "../../lib/assistant/images";

export type ImageProblem = "type" | "size" | "unreadable" | "count";

export interface NewImage {
  id: string;
  blob: Blob;
  w: number;
  h: number;
}

export class ImageError extends Error {
  constructor(readonly problem: ImageProblem) {
    super(problem);
  }
}

/** For the file picker. */
export const IMAGE_ACCEPT = IMAGE_TYPES.join(",");
/** Largest original opened; a phone photo is 3 to 12 MB. */
export const MAX_SOURCE_MB = 20;

/** A size scaled down to fit `max` on its long side; never up, never under one pixel. */
export function fitWithin(w: number, h: number, max: number): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

export async function prepareImage(file: Blob): Promise<Omit<NewImage, "id">> {
  if (!sniffImage(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) throw new ImageError("type");
  if (file.size > MAX_SOURCE_MB * 1024 * 1024) throw new ImageError("size");
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new ImageError("unreadable");
  try {
    // Quality first, then size: a full-page screenshot stays readable longest that way.
    for (const [side, quality] of [[MAX_IMAGE_SIDE, 0.85], [MAX_IMAGE_SIDE, 0.7], [1200, 0.7], [900, 0.6]] as const) {
      const { w, h } = fitWithin(bitmap.width, bitmap.height, side);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext("2d");
      if (!context) break;
      // JPEG has no transparency: without a background it turns black.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, w, h);
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, w, h);
      const blob = await toJpeg(canvas, quality);
      if (blob?.type === "image/jpeg" && blob.size <= MAX_IMAGE_BYTES) return { blob, w, h };
    }
  } finally {
    bitmap.close();
  }
  throw new ImageError("unreadable");
}
