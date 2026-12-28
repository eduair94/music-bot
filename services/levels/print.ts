import { existsSync } from "node:fs";
import { join } from "node:path";
import { GlobalFonts, type Image, loadImage, type SKRSContext2D } from "@napi-rs/canvas";

/**
 * The printed look every Bypass card shares (the listening card, and the
 * official server's cards in services/hq/cards.ts): stock and ink colours, the
 * two typefaces, type that shrinks to fit, rules and paper grain. Tokens from
 * DESIGN.md.
 */

export const C = {
  stock: "#f2ede4",
  stockDeep: "#e8e1d4",
  ink: "#151515",
  ink2: "#3d3a35",
  ink3: "#6b665d",
  rule: "#cfc6b8"
};

/** Non-Latin names fall through to Noto (Docker image) or the OS fonts (dev). */
const FALLBACK = `"Noto Sans", "Noto Sans CJK JP", "Noto Sans Arabic", "Noto Sans Thai", "Noto Color Emoji", "Segoe UI", "Segoe UI Emoji", sans-serif`;
const CONDENSED = `BillCondensed, ${FALLBACK}`;
const SANS = `BillSans, ${FALLBACK}`;

export function assetDir(): string {
  const candidates = [
    join(process.cwd(), "assets", "profile"),
    join(__dirname, "..", "..", "assets", "profile"),
    join(__dirname, "..", "..", "..", "assets", "profile")
  ];
  return candidates.find((dir) => existsSync(join(dir, "grain.png"))) ?? candidates[0];
}

let fontsReady = false;
export function registerFonts(dir: string): void {
  if (fontsReady) return;
  fontsReady = true;
  const fonts = join(dir, "fonts");
  GlobalFonts.registerFromPath(join(fonts, "Anybody-ExtraBold.ttf"), "BillCondensed");
  GlobalFonts.registerFromPath(join(fonts, "PublicSans-Regular.ttf"), "BillSans");
  GlobalFonts.registerFromPath(join(fonts, "PublicSans-Bold.ttf"), "BillSans");
}

const imageCache = new Map<string, Promise<Image>>();
export function cachedImage(path: string): Promise<Image> {
  let image = imageCache.get(path);
  if (!image) {
    image = loadImage(path);
    image.catch(() => imageCache.delete(path));
    imageCache.set(path, image);
  }
  return image;
}

/** Largest size in [min, max] at which `text` fits `width`; ellipsised at min. */
export function fit(ctx: SKRSContext2D, text: string, font: (size: number) => string, max: number, min: number, width: number): { text: string; size: number } {
  for (let size = max; size >= min; size -= 2) {
    ctx.font = font(size);
    if (ctx.measureText(text).width <= width) return { text, size };
  }
  ctx.font = font(min);
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return { text: `${cut.trimEnd()}…`, size: min };
}

export const condensed = (size: number) => `800 ${size}px ${CONDENSED}`;
export const sans = (weight: 400 | 700) => (size: number) => `${weight} ${size}px ${SANS}`;

/** Letter-spaced small caps label. */
export function label(ctx: SKRSContext2D, text: string, x: number, y: number, color = C.ink3, size = 13, align: CanvasTextAlign = "left"): void {
  ctx.font = sans(700)(size);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.letterSpacing = "1.6px";
  ctx.fillText(text.toLocaleUpperCase(), x, y);
  ctx.letterSpacing = "0px";
  ctx.textAlign = "left";
}

export function rule(ctx: SKRSContext2D, x0: number, x1: number, y: number, color = C.ink, width = 2): void {
  ctx.fillStyle = color;
  ctx.fillRect(x0, y - width / 2, x1 - x0, width);
}

/** Paper grain over everything, so ink and art sit in the same print. */
export async function drawGrain(ctx: SKRSContext2D, dir: string, width: number, height: number): Promise<void> {
  const grain = await cachedImage(join(dir, "grain.png")).catch(() => null);
  if (!grain) return;
  ctx.save();
  ctx.globalAlpha = 0.55;
  const pattern = ctx.createPattern(grain, "repeat");
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
}

/** A two-ink stamp on its own disc of card stock: readable over art and on Discord's dark theme. */
export function drawPaperStamp(ctx: SKRSContext2D, stamp: Image, x: number, y: number, size: number): void {
  ctx.save();
  ctx.fillStyle = C.stock;
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  const inset = size * 0.04;
  ctx.drawImage(stamp, x + inset, y + inset, size - inset * 2, size - inset * 2);
  ctx.restore();
}
