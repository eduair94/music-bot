import { join } from "node:path";
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { assetDir, C, cachedImage, condensed, drawGrain, drawPaperStamp, fit, label, registerFonts, rule, sans } from "../../../services/levels/print";
import type { BadgeId, BadgeState, SkinId } from "../../../shared/rewards";

/**
 * The two pictures of the Pass: the badge sheet and the skin rack, printed
 * like the listening card. What is still missing shows as a faint stamp, so
 * people see what they are collecting. The caller supplies every word. WebP:
 * a sixth of the PNG, so the tab opens sooner on a phone.
 *
 * No blend modes or filters here: `encode` draws on the thread every server's
 * audio is sent from, and one such layer per badge held it ten times longer
 * than the listening card does.
 */

const W = 1200;
const SCALE = 1.25;
const MARGIN = 44;

function page(height: number) {
  const canvas = createCanvas(Math.round(W * SCALE), Math.round(height * SCALE));
  const ctx = canvas.getContext("2d");
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = C.stock;
  ctx.fillRect(0, 0, W, height);
  return { canvas, ctx };
}

function header(ctx: SKRSContext2D, title: string, note: string): number {
  const line = fit(ctx, title.toLocaleUpperCase(), condensed, 76, 36, W - MARGIN * 2 - 230);
  ctx.font = condensed(line.size);
  ctx.fillStyle = C.ink;
  ctx.fillText(line.text, MARGIN - 2, 98);
  label(ctx, note, W - MARGIN, 96, C.ink2, 17, "right");
  rule(ctx, MARGIN, W - MARGIN, 122, C.ink, 3);
  return 122;
}

function bar(ctx: SKRSContext2D, x: number, y: number, width: number, ratio: number): void {
  ctx.fillStyle = C.stockDeep;
  ctx.fillRect(x, y, width, 8);
  ctx.fillStyle = C.ink;
  ctx.fillRect(x, y, width * Math.min(1, ratio), 8);
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, width, 8);
}

export interface SheetBadge extends BadgeState {
  name: string;
  /** "340 / 600" on a badge under way. */
  progress: string;
}

const COLS = 5;
const CELL_H = 226;
const STAMP = 148;

export async function renderBadgeSheet(input: { title: string; note: string; footer: string; badges: SheetBadge[] }): Promise<Buffer> {
  const dir = assetDir();
  registerFonts(dir);
  const rows = Math.ceil(input.badges.length / COLS);
  const height = 122 + 26 + rows * CELL_H + 40;
  const { canvas, ctx } = page(height);
  const top = header(ctx, input.title, input.note) + 26;
  const cellW = (W - MARGIN * 2) / COLS;

  for (const [i, badge] of input.badges.entries()) {
    const cx = MARGIN + cellW * (i % COLS) + cellW / 2;
    const y = top + Math.floor(i / COLS) * CELL_H;
    const stamp = await cachedImage(join(dir, "badges", `${badge.id}.webp`)).catch(() => null);
    if (stamp) {
      ctx.save();
      ctx.translate(cx, y + STAMP / 2);
      if (badge.owned) ctx.rotate(((((i * 7) % 5) - 2) * 2 * Math.PI) / 180);
      else ctx.globalAlpha = 0.17;
      ctx.drawImage(stamp, -STAMP / 2, -STAMP / 2, STAMP, STAMP);
      ctx.restore();
    }
    ctx.textAlign = "center";
    const name = fit(ctx, badge.name, sans(700), 18, 12, cellW - 14);
    ctx.font = sans(700)(name.size);
    ctx.fillStyle = badge.owned ? C.ink : C.ink3;
    ctx.fillText(name.text, cx, y + STAMP + 24);
    if (!badge.owned && badge.value > 0) {
      bar(ctx, cx - 56, y + STAMP + 34, 112, badge.value / badge.target);
      ctx.font = sans(400)(14);
      ctx.fillStyle = C.ink2;
      ctx.fillText(badge.progress, cx, y + STAMP + 60);
    }
    ctx.textAlign = "left";
  }
  label(ctx, input.footer, W - MARGIN, height - 22, C.ink3, 12, "right");
  await drawGrain(ctx, dir, W, height);
  return canvas.encode("webp", 90);
}

/** One badge on its paper disc, for the small picture beside a post. */
export async function renderBadge(id: BadgeId): Promise<Buffer> {
  const size = 256;
  const canvas = createCanvas(size, size);
  drawPaperStamp(canvas.getContext("2d"), await cachedImage(join(assetDir(), "badges", `${id}.webp`)), 0, 0, size);
  return canvas.encode("png");
}

export interface RackSkin {
  id: SkinId;
  name: string;
  /** What unlocks it, or that it is on the card. */
  note: string;
  unlocked: boolean;
  inUse: boolean;
}

/** The skins side by side; the locked ones are faint. */
export async function renderSkinRack(input: { title: string; note: string; footer: string; skins: RackSkin[] }): Promise<Buffer> {
  const dir = assetDir();
  registerFonts(dir);
  const perRow = 4;
  const gap = 20;
  const w = (W - MARGIN * 2 - gap * (perRow - 1)) / perRow;
  const h = w * 1.5;
  const rowH = h + 74;
  const rows = Math.ceil(input.skins.length / perRow);
  const height = 122 + 28 + rows * rowH + 36;
  const { canvas, ctx } = page(height);
  const top = header(ctx, input.title, input.note) + 28;

  for (const [i, skin] of input.skins.entries()) {
    const x = MARGIN + (i % perRow) * (w + gap);
    const y = top + Math.floor(i / perRow) * rowH;
    const art = await cachedImage(join(dir, "skins", `${skin.id}.webp`)).catch(() => null);
    ctx.fillStyle = C.stockDeep;
    ctx.fillRect(x, y, w, h);
    if (art) {
      ctx.save();
      if (!skin.unlocked) ctx.globalAlpha = 0.22;
      ctx.drawImage(art, x, y, w, h);
      ctx.restore();
    }
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = skin.inUse ? 7 : 2;
    ctx.strokeRect(x, y, w, h);
    const name = fit(ctx, skin.name.toLocaleUpperCase(), condensed, 27, 16, w);
    ctx.font = condensed(name.size);
    ctx.fillStyle = skin.unlocked ? C.ink : C.ink3;
    ctx.fillText(name.text, x, y + h + 32);
    const note = fit(ctx, skin.note, sans(400), 15, 11, w);
    ctx.font = sans(400)(note.size);
    ctx.fillStyle = C.ink2;
    ctx.fillText(note.text, x, y + h + 53);
  }
  label(ctx, input.footer, W - MARGIN, height - 20, C.ink3, 12, "right");
  await drawGrain(ctx, dir, W, height);
  return canvas.encode("webp", 90);
}
