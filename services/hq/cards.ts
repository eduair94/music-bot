import { join } from "node:path";
import { type Canvas, createCanvas, loadImage, type SKRSContext2D } from "@napi-rs/canvas";
import { assetDir, C, cachedImage, condensed, drawGrain, fit, label, registerFonts, rule, sans } from "../levels/print";

/**
 * The official server's printed cards: the ticket of someone who arrives and
 * the week's numbers. Same bill as the listening card (levels/print.ts),
 * always in English like the server. Pure input -> PNG.
 */

const W = 1200;
const H = 675;
const SCALE = 1.6;
/** The logo's violet, dark enough to read on the stock. */
const VIOLET = "#6d3fd1";
const MARGIN = 48;

async function print(draw: (ctx: SKRSContext2D, dir: string) => Promise<void> | void): Promise<Buffer> {
  const dir = assetDir();
  registerFonts(dir);
  const canvas: Canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext("2d");
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = C.stock;
  ctx.fillRect(0, 0, W, H);
  await draw(ctx, dir);
  await drawGrain(ctx, dir, W, H);
  // Async encode: the sync one holds the thread every server's audio is sent from.
  return canvas.encode("png");
}

function text(ctx: SKRSContext2D, value: string, x: number, y: number, max: number, min: number, width: number, color = C.ink): number {
  const line = fit(ctx, value, condensed, max, min, width);
  ctx.font = condensed(line.size);
  ctx.fillStyle = color;
  ctx.fillText(line.text, x, y);
  return line.size;
}

const day = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(date);

// ── Arrival ───────────────────────────────────────────────────────────────────

export interface ArrivalCardInput {
  name: string;
  avatar: Buffer | null;
  number: number;
  since: Date;
}

const STUB_W = 430;

/** Decorative bars, the same for the same number. */
function drawBarcode(ctx: SKRSContext2D, seed: number, x: number, y: number, width: number, height: number): void {
  let state = (seed * 2654435761) >>> 0 || 1;
  ctx.fillStyle = C.ink;
  for (let at = x; at < x + width; ) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const bar = 2 + ((state >>> 24) % 4);
    const gap = 2 + ((state >>> 16) % 4);
    if (at + bar > x + width) break;
    ctx.fillRect(at, y, bar, height);
    at += bar + gap;
  }
}

export function renderArrivalCard(input: ArrivalCardInput): Promise<Buffer> {
  return print(async (ctx, dir) => {
    // The stub: art with the person's picture in the middle.
    const art = await cachedImage(join(dir, "genres", "mixed.webp")).catch(() => null);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, STUB_W, H);
    ctx.clip();
    ctx.fillStyle = C.stockDeep;
    ctx.fillRect(0, 0, STUB_W, H);
    if (art) {
      const scale = Math.max(STUB_W / art.width, H / art.height);
      ctx.drawImage(art, (STUB_W - art.width * scale) / 2, (H - art.height * scale) / 2, art.width * scale, art.height * scale);
    }
    ctx.restore();
    const cx = STUB_W / 2;
    const cy = H / 2;
    const radius = 122;
    ctx.fillStyle = C.stock;
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = VIOLET;
    ctx.lineWidth = 6;
    ctx.stroke();
    const avatar = input.avatar ? await loadImage(input.avatar).catch(() => null) : null;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    if (avatar) ctx.drawImage(avatar, cx - radius, cy - radius, radius * 2, radius * 2);
    else {
      ctx.fillStyle = VIOLET;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.textAlign = "center";
      text(ctx, [...input.name][0]?.toLocaleUpperCase() ?? "?", cx, cy + 50, 140, 60, radius * 1.6, C.stock);
      ctx.textAlign = "left";
    }
    ctx.restore();

    // The tear line.
    ctx.fillStyle = C.ink;
    ctx.fillRect(STUB_W, 0, 3, H);
    ctx.fillStyle = C.rule;
    for (let y = 14; y < H; y += 22) {
      ctx.beginPath();
      ctx.arc(STUB_W + 24, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    const x0 = STUB_W + 60;
    const x1 = W - MARGIN;
    const width = x1 - x0;
    label(ctx, "Bypass presents", x0, 72, C.ink3, 15);
    text(ctx, "WELCOME", x0 - 2, 146, 78, 78, width, VIOLET);
    // A long name gets smaller but stays centred on its line.
    const size = fit(ctx, input.name.toLocaleUpperCase(), condensed, 118, 40, width).size;
    text(ctx, input.name.toLocaleUpperCase(), x0 - 2, 262 - (118 - size) * 0.36, 118, 40, width);
    ctx.font = sans(400)(23);
    ctx.fillStyle = C.ink2;
    ctx.fillText("You're on the list: crew perks are on in every", x0, 322);
    ctx.fillText("server where you listen with Bypass.", x0, 354);

    rule(ctx, x0, x1, 398);
    const facts = [
      { name: "Crew member", value: `No. ${input.number.toLocaleString("en-US")}` },
      { name: "Since", value: day(input.since, { month: "short", day: "numeric", year: "numeric" }) },
      { name: "Admits", value: "All stages" }
    ];
    const column = width / facts.length;
    facts.forEach((fact, i) => {
      const x = x0 + i * column;
      label(ctx, fact.name, x, 432, C.ink3, 13);
      text(ctx, fact.value.toLocaleUpperCase(), x, 474, 36, 18, column - 20);
    });
    rule(ctx, x0, x1, 506);
    drawBarcode(ctx, input.number, x0, 534, width, 72);
    label(ctx, "bypassmusicbot.com", x1, 640, C.ink3, 12, "right");
  });
}

// ── The week ──────────────────────────────────────────────────────────────────

export interface StatsCardInput {
  servers: number;
  listeners: number;
  songs: number;
  hours: number;
  /** Seven full UTC days, oldest first (YYYY-MM-DD). */
  days: Array<{ date: string; hours: number }>;
  /** Most asked for first; may be empty. */
  artists: string[];
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/** Hours heard per day: one series, so one ink; the best day carries its number. */
function drawDays(ctx: SKRSContext2D, days: StatsCardInput["days"], x0: number, x1: number, top: number, base: number): void {
  const best = Math.max(...days.map((d) => d.hours), 0);
  const slot = (x1 - x0) / Math.max(1, days.length);
  const bar = Math.min(44, slot * 0.6);
  const room = base - top - 30;
  const labelled = days.findIndex((d) => d.hours === best && best > 0);
  days.forEach((d, i) => {
    const center = x0 + slot * (i + 0.5);
    const height = best > 0 ? (d.hours / best) * room : 0;
    if (height > 0) {
      const h = Math.max(3, height);
      ctx.fillStyle = VIOLET;
      ctx.beginPath();
      ctx.roundRect(center - bar / 2, base - h, bar, h, [Math.min(4, h), Math.min(4, h), 0, 0]);
      ctx.fill();
    }
    ctx.textAlign = "center";
    if (i === labelled) {
      ctx.font = sans(700)(17);
      ctx.fillStyle = C.ink;
      ctx.fillText(`${whole(d.hours)} h`, center, base - height - 10);
    }
    ctx.font = sans(400)(16);
    ctx.fillStyle = C.ink3;
    ctx.fillText(day(new Date(`${d.date}T00:00:00Z`), { weekday: "short" }), center, base + 26);
    ctx.textAlign = "left";
  });
  rule(ctx, x0, x1, base, C.rule, 2);
}

function drawLineup(ctx: SKRSContext2D, artists: string[], x0: number, width: number, top: number, bottom: number): void {
  const names = artists.slice(0, 6).map((a) => a.toLocaleUpperCase());
  const rows = [
    { names: names.slice(0, 1), max: 58, color: C.ink },
    { names: names.slice(1, 2), max: 42, color: C.ink },
    { names: names.slice(2, 4), max: 30, color: C.ink },
    { names: names.slice(4, 6), max: 24, color: C.ink2 }
  ].filter((r) => r.names.length);
  const lines = rows.map((r) => ({ ...fit(ctx, r.names.join("  •  "), condensed, r.max, 16, width), color: r.color }));
  const height = lines.reduce((sum, l) => sum + l.size * 0.86 + 16, -16);
  let y = top + Math.max(0, (bottom - top - height) / 2);
  for (const line of lines) {
    y += line.size * 0.86;
    ctx.font = condensed(line.size);
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, x0, y);
    y += 16;
  }
}

export function renderStatsCard(input: StatsCardInput): Promise<Buffer> {
  return print((ctx) => {
    const x0 = MARGIN;
    const x1 = W - MARGIN;
    const first = input.days[0]?.date;
    const last = input.days.at(-1)?.date;
    label(ctx, "Bypass presents", x0, 58, C.ink3, 15);
    if (first && last) {
      const span = [first, last].map((d) => day(new Date(`${d}T00:00:00Z`), { month: "short", day: "numeric" })).join(" to ");
      label(ctx, span, x1, 58, C.ink3, 15, "right");
    }
    text(ctx, "THIS WEEK ON BYPASS", x0 - 2, 138, 84, 60, x1 - x0);

    rule(ctx, x0, x1, 168);
    const numbers = [
      { name: "Servers", value: whole(input.servers) },
      { name: "Listeners", value: whole(input.listeners) },
      { name: "Songs played", value: whole(input.songs) },
      { name: "Hours heard", value: whole(input.hours) }
    ];
    const column = (x1 - x0) / numbers.length;
    numbers.forEach((n, i) => {
      const x = x0 + i * column;
      if (i > 0) {
        ctx.fillStyle = C.rule;
        ctx.fillRect(x - 20, 186, 1.5, 104);
      }
      label(ctx, n.name, x, 204, C.ink3, 14);
      text(ctx, n.value, x, 278, 76, 36, column - 36);
    });
    rule(ctx, x0, x1, 308);

    // Without artists to name, the days take the whole width.
    const split = input.artists.length > 0 ? 610 : x1;
    label(ctx, "Hours heard per day (UTC)", x0, 344, C.ink3, 14);
    drawDays(ctx, input.days, x0, split, 362, 588);
    if (input.artists.length > 0) {
      const left = split + 50;
      ctx.fillStyle = C.rule;
      ctx.fillRect(split + 24, 326, 1.5, 290);
      label(ctx, "Most requested artists", left, 344, C.ink3, 14);
      drawLineup(ctx, input.artists, left, x1 - left, 366, 612);
    }
    label(ctx, "bypassmusicbot.com", x1, 652, C.ink3, 12, "right");
  });
}
