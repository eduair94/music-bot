import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Canvas, createCanvas, GlobalFonts, type Image, loadImage, type SKRSContext2D } from "@napi-rs/canvas";
import type { GenrePanel, LevelProgress, Tier } from "./logic";

/**
 * The listening card: a 1200x675 (drawn at SCALE) festival-bill print. Genre
 * panel or personal poster on the left, the person's top artists as a lineup
 * on the right. Tokens and faces from DESIGN.md (stock, ink, stage colours,
 * Anybody condensed caps, Public Sans). Pure input -> PNG; the caller supplies
 * every word already translated.
 */

const W = 1200;
const H = 675;
/** Pixel density: 1920x1080 output stays sharp in Discord's full view. */
export const SCALE = 1.6;

const C = {
  stock: "#f2ede4",
  stockDeep: "#e8e1d4",
  ink: "#151515",
  ink2: "#3d3a35",
  ink3: "#6b665d",
  rule: "#cfc6b8"
};

const PANEL_W = 450;
const X0 = 500;
const X1 = 1160;
const COL_W = X1 - X0;

/** Non-Latin names fall through to Noto (Docker image) or the OS fonts (dev). */
const FALLBACK = `"Noto Sans", "Noto Sans CJK JP", "Noto Sans Arabic", "Noto Sans Thai", "Noto Color Emoji", "Segoe UI", "Segoe UI Emoji", sans-serif`;
const CONDENSED = `BillCondensed, ${FALLBACK}`;
const SANS = `BillSans, ${FALLBACK}`;

function assetDir(): string {
  const candidates = [
    join(process.cwd(), "assets", "profile"),
    join(__dirname, "..", "..", "assets", "profile"),
    join(__dirname, "..", "..", "..", "assets", "profile")
  ];
  return candidates.find((dir) => existsSync(join(dir, "grain.png"))) ?? candidates[0];
}

let fontsReady = false;
function registerFonts(dir: string): void {
  if (fontsReady) return;
  fontsReady = true;
  const fonts = join(dir, "fonts");
  GlobalFonts.registerFromPath(join(fonts, "Anybody-ExtraBold.ttf"), "BillCondensed");
  GlobalFonts.registerFromPath(join(fonts, "PublicSans-Regular.ttf"), "BillSans");
  GlobalFonts.registerFromPath(join(fonts, "PublicSans-Bold.ttf"), "BillSans");
}

const imageCache = new Map<string, Promise<Image>>();
function cachedImage(path: string): Promise<Image> {
  let image = imageCache.get(path);
  if (!image) {
    image = loadImage(path);
    image.catch(() => imageCache.delete(path));
    imageCache.set(path, image);
  }
  return image;
}

export interface CardLabels {
  presents: string;
  /** "Level 12" */
  level: string;
  tier: string;
  /** "340 / 460 XP · 120 XP to level 13" */
  progress: string;
  lineup: string;
  /** Shown instead of the lineup while no artist is known yet. */
  lineupEmpty: string;
  stats: Array<{ label: string; value: string }>;
  footer: string;
}

export interface CardInput {
  name: string;
  avatar: Buffer | null;
  progress: LevelProgress;
  tier: Tier;
  /** Display names, most listened first (up to 6 are printed). */
  artists: string[];
  panel: GenrePanel;
  /** Personal poster bytes; replaces the genre panel. */
  poster: Buffer | null;
  labels: CardLabels;
}

/** Largest size in [min, max] at which `text` fits `width`; ellipsised at min. */
function fit(ctx: SKRSContext2D, text: string, font: (size: number) => string, max: number, min: number, width: number): { text: string; size: number } {
  for (let size = max; size >= min; size -= 2) {
    ctx.font = font(size);
    if (ctx.measureText(text).width <= width) return { text, size };
  }
  ctx.font = font(min);
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return { text: `${cut.trimEnd()}…`, size: min };
}

const condensed = (size: number) => `800 ${size}px ${CONDENSED}`;
const sans = (weight: 400 | 700) => (size: number) => `${weight} ${size}px ${SANS}`;

/** Letter-spaced small caps label. */
function label(ctx: SKRSContext2D, text: string, x: number, y: number, color = C.ink3, size = 13, align: CanvasTextAlign = "left"): void {
  ctx.font = sans(700)(size);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.letterSpacing = "1.6px";
  ctx.fillText(text.toLocaleUpperCase(), x, y);
  ctx.letterSpacing = "0px";
  ctx.textAlign = "left";
}

function rule(ctx: SKRSContext2D, x0: number, x1: number, y: number, color = C.ink, width = 2): void {
  ctx.fillStyle = color;
  ctx.fillRect(x0, y - width / 2, x1 - x0, width);
}

async function drawPanel(ctx: SKRSContext2D, input: CardInput, dir: string): Promise<void> {
  let art: Image | null = null;
  if (input.poster) art = await loadImage(input.poster).catch(() => null);
  art ??= await cachedImage(join(dir, "genres", `${input.panel}.webp`)).catch(() => null);
  if (art) {
    // Cover-fit into the panel.
    const scale = Math.max(PANEL_W / art.width, H / art.height);
    const w = art.width * scale;
    const h = art.height * scale;
    ctx.drawImage(art, (PANEL_W - w) / 2, (H - h) / 2, w, h);
  } else {
    ctx.fillStyle = C.stockDeep;
    ctx.fillRect(0, 0, PANEL_W, H);
  }
  // Ticket-stub edge: a printed rule and a perforation.
  rule(ctx, PANEL_W, PANEL_W + 3, H / 2, C.ink, H);
  ctx.fillStyle = C.stock;
  for (let y = 14; y < H; y += 22) {
    ctx.beginPath();
    ctx.arc(PANEL_W + 22, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = C.rule;
  for (let y = 14; y < H; y += 22) {
    ctx.beginPath();
    ctx.arc(PANEL_W + 22, y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

async function drawAvatar(ctx: SKRSContext2D, avatar: Buffer | null, color: string): Promise<void> {
  if (!avatar) return;
  const image = await loadImage(avatar).catch(() => null);
  if (!image) return;
  const size = 112;
  const x = 32;
  const y = H - size - 32;
  ctx.save();
  ctx.fillStyle = C.stock;
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2 + 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(image, x, y, size, size);
  ctx.restore();
}

async function drawStamp(ctx: SKRSContext2D, tier: Tier, dir: string): Promise<void> {
  const stamp = await cachedImage(join(dir, "tiers", `${tier.stamp}.webp`)).catch(() => null);
  if (!stamp) return;
  const size = 132;
  ctx.save();
  ctx.translate(X1 - size / 2 + 8, 92);
  ctx.rotate((-9 * Math.PI) / 180);
  ctx.globalAlpha = 0.92;
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(stamp, -size / 2, -size / 2, size, size);
  ctx.restore();
}

function drawHeader(ctx: SKRSContext2D, input: CardInput): number {
  label(ctx, input.labels.presents, X0, 58);
  const nameWidth = COL_W - 150;
  const name = fit(ctx, input.name.toLocaleUpperCase(), condensed, 84, 40, nameWidth);
  ctx.font = condensed(name.size);
  ctx.fillStyle = C.ink;
  ctx.textBaseline = "alphabetic";
  // The name line keeps the height of the largest size, so a long (smaller) name
  // sits centred in it and nothing below moves.
  const lineTop = 58 + 16;
  const lineH = 84 * 0.86;
  const nameY = lineTop + lineH - (lineH - name.size * 0.86) / 2;
  ctx.fillText(name.text, X0 - 2, nameY);

  const levelY = lineTop + lineH + 44;
  ctx.font = condensed(34);
  ctx.fillStyle = input.tier.color;
  const levelText = `${input.labels.level.toLocaleUpperCase()}  ·  ${input.labels.tier.toLocaleUpperCase()}`;
  ctx.fillText(fit(ctx, levelText, condensed, 34, 22, COL_W - 150).text, X0, levelY);
  return levelY;
}

function drawProgress(ctx: SKRSContext2D, input: CardInput, top: number): number {
  const y = top + 22;
  const h = 18;
  ctx.fillStyle = C.stockDeep;
  ctx.fillRect(X0, y, COL_W, h);
  ctx.fillStyle = input.tier.color;
  ctx.fillRect(X0, y, Math.max(h / 2, COL_W * input.progress.ratio), h);
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 2;
  ctx.strokeRect(X0, y, COL_W, h);
  ctx.font = sans(400)(16);
  ctx.fillStyle = C.ink2;
  ctx.fillText(fit(ctx, input.labels.progress, sans(400), 16, 13, COL_W).text, X0, y + h + 24);
  return y + h + 24;
}

/** The festival bill: headliner, then two smaller rows. */
function drawLineup(ctx: SKRSContext2D, input: CardInput, top: number, bottom: number): void {
  const y0 = top + 34;
  rule(ctx, X0, X1, y0);
  label(ctx, input.labels.lineup, X0, y0 + 26);
  const artists = input.artists.slice(0, 6).map((a) => a.toLocaleUpperCase());
  if (artists.length === 0) {
    ctx.font = sans(400)(20);
    ctx.fillStyle = C.ink2;
    ctx.fillText(fit(ctx, input.labels.lineupEmpty, sans(400), 20, 14, COL_W).text, X0, y0 + 74);
    return;
  }
  const areaTop = y0 + 40;
  const space = bottom - areaTop;
  // Measure every line first, then centre the block in the space it has.
  const lines: Array<{ text: string; size: number; color: string; gap: number }> = [];
  const head = fit(ctx, artists[0], condensed, Math.min(72, Math.floor(space * 0.42)), 30, COL_W);
  lines.push({ ...head, color: C.ink, gap: 0 });
  const rows: Array<{ names: string[]; max: number; color: string }> = [
    { names: artists.slice(1, 3), max: 38, color: C.ink },
    { names: artists.slice(3, 6), max: 27, color: C.ink2 }
  ];
  for (const row of rows) {
    if (row.names.length === 0) break;
    const line = fit(ctx, row.names.join("  •  "), condensed, row.max, 16, COL_W);
    lines.push({ ...line, color: row.color, gap: line.size * 0.3 + 6 });
  }
  const blockH = lines.reduce((h, l) => h + l.gap + l.size * 0.86, 0);
  let y = areaTop + Math.max(0, (space - blockH) / 2);
  for (const line of lines) {
    y += line.gap + line.size * 0.86;
    if (y > bottom) break;
    ctx.font = condensed(line.size);
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, X0 - (line === lines[0] ? 1 : 0), y);
  }
}

function drawStats(ctx: SKRSContext2D, input: CardInput): void {
  const top = H - 128;
  rule(ctx, X0, X1, top);
  const stats = input.labels.stats.slice(0, 4);
  const colW = COL_W / stats.length;
  stats.forEach((stat, i) => {
    const x = X0 + i * colW;
    if (i > 0) {
      ctx.fillStyle = C.rule;
      ctx.fillRect(x - 12, top + 18, 1.5, 70);
    }
    label(ctx, stat.label, x, top + 34, C.ink3, 12);
    const value = fit(ctx, stat.value.toLocaleUpperCase(), condensed, 40, 18, colW - 24);
    ctx.font = condensed(value.size);
    ctx.fillStyle = C.ink;
    ctx.fillText(value.text, x, top + 34 + 14 + value.size * 0.86);
  });
  label(ctx, input.labels.footer, X1, H - 18, C.ink3, 11, "right");
}

/** Draws the card; returns PNG bytes. */
export async function renderCard(input: CardInput): Promise<Buffer> {
  const dir = assetDir();
  registerFonts(dir);
  const canvas: Canvas = createCanvas(Math.round(W * SCALE), Math.round(H * SCALE));
  const ctx = canvas.getContext("2d");
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = C.stock;
  ctx.fillRect(0, 0, W, H);
  await drawPanel(ctx, input, dir);
  await drawAvatar(ctx, input.avatar, input.tier.color);
  await drawStamp(ctx, input.tier, dir);
  const levelY = drawHeader(ctx, input);
  const progressY = drawProgress(ctx, input, levelY);
  drawLineup(ctx, input, progressY, H - 128 - 18);
  drawStats(ctx, input);

  // Paper grain over everything, so ink and art sit in the same print.
  const grain = await cachedImage(join(dir, "grain.png")).catch(() => null);
  if (grain) {
    ctx.save();
    ctx.globalAlpha = 0.55;
    const pattern = ctx.createPattern(grain, "repeat");
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }
  // Async encode: the sync one holds the thread every server's audio is sent from.
  return canvas.encode("png");
}
