import { createCanvas, loadImage } from "@napi-rs/canvas";
import { ListenerPoster, ListenerProfile } from "../../models/ListenerProfile";
import { getRedis } from "../../shared/services/redis";
import { personalPosterPrompt, TIER_ART } from "./art";
import { type GenrePanel, levelForXp, POSTER_LEVEL, tierForLevel } from "./logic";

/**
 * Personal poster (level POSTER_LEVEL and up): a one-off artwork from the
 * person's genres, made with the OpenAI Images API. Off unless
 * OPENAI_API_KEY is set. One per person per cooldown, or sooner when they
 * reach a new tier; the fleet makes at most LEVELS_POSTER_MONTHLY_CAP a month.
 */

const COOLDOWN_DAYS = 14;
const MODEL = () => (process.env.LEVELS_POSTER_MODEL || "gpt-image-2.6-sunburst").trim();
const QUALITY = () => (process.env.LEVELS_POSTER_QUALITY || "medium").trim();
const MONTHLY_CAP = () => {
  const n = Number(process.env.LEVELS_POSTER_MONTHLY_CAP);
  return Number.isFinite(n) && n >= 0 ? n : 60;
};
const API_TIMEOUT_MS = 180_000;

export const posterEnabled = (): boolean => Boolean(process.env.OPENAI_API_KEY?.trim());

export type PosterRefusal = "disabled" | "level" | "cooldown" | "cap" | "busy" | "failed";

export interface PosterState {
  xp: number;
  posterAt: Date | null;
  posterLevel: number;
}

/** Why a poster can't be made now, or null when it can. `readyAt` = when the cooldown ends. */
export function posterBlock(state: PosterState, now = Date.now()): { reason: PosterRefusal; readyAt?: Date } | null {
  if (!posterEnabled()) return { reason: "disabled" };
  const level = levelForXp(state.xp);
  if (level < POSTER_LEVEL) return { reason: "level" };
  if (!state.posterAt) return null;
  // A new tier earns a new poster right away.
  if (tierForLevel(level).id !== tierForLevel(state.posterLevel || 1).id) return null;
  const readyAt = new Date(state.posterAt.getTime() + COOLDOWN_DAYS * 86_400_000);
  return readyAt.getTime() > now ? { reason: "cooldown", readyAt } : null;
}

/** Fleet-wide: two bots must not print one person's poster twice. */
const LOCK_TTL_S = 240;
const lockKey = (userId: string) => `levels:poster:lock:${userId}`;

/** One image from the Images API (exported for scripts/levels/previewCard.ts). */
export async function callOpenAi(prompt: string): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY?.trim()}`, "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL(), prompt, size: "1024x1536", quality: QUALITY(), n: 1, output_format: "jpeg" }),
      signal: controller.signal
    });
    const body = (await res.json().catch(() => null)) as { data?: Array<{ b64_json?: string }>; error?: { message?: string } } | null;
    const b64 = body?.data?.[0]?.b64_json;
    if (!res.ok || !b64) throw new Error(`OpenAI ${res.status}: ${body?.error?.message ?? "no image"}`);
    return Buffer.from(b64, "base64");
  } finally {
    clearTimeout(timer);
  }
}

/** Card-panel size JPEG (600x900), so a poster is ~150 KB in Mongo instead of ~1 MB. */
export async function shrink(image: Buffer): Promise<Buffer> {
  const img = await loadImage(image);
  const canvas = createCanvas(600, 900);
  canvas.getContext("2d").drawImage(img, 0, 0, 600, 900);
  return canvas.encode("jpeg", 88);
}

const monthKey = () => `levels:posters:${new Date().toISOString().slice(0, 7)}`;

async function spendMonthlySlot(): Promise<boolean> {
  const key = monthKey();
  const redis = getRedis();
  const used = await redis.incr(key);
  if (used === 1) await redis.expire(key, 40 * 86_400);
  if (used > MONTHLY_CAP()) {
    await redis.decr(key);
    return false;
  }
  return true;
}

/**
 * Makes and stores the person's poster. The caller checks posterBlock first;
 * this checks it again against the stored profile.
 */
export async function makePoster(userId: string, genres: GenrePanel[]): Promise<{ ok: true; image: Buffer } | { ok: false; reason: PosterRefusal }> {
  if ((await getRedis().set(lockKey(userId), "1", "EX", LOCK_TTL_S, "NX")) !== "OK") return { ok: false, reason: "busy" };
  try {
    const profile = await ListenerProfile.findOne({ userId }).lean().exec();
    const state = { xp: profile?.xp ?? 0, posterAt: profile?.posterAt ?? null, posterLevel: profile?.posterLevel ?? 0 };
    const block = posterBlock(state);
    if (block) return { ok: false, reason: block.reason };
    if (!(await spendMonthlySlot())) return { ok: false, reason: "cap" };

    const level = levelForXp(state.xp);
    const tier = tierForLevel(level);
    const prompt = personalPosterPrompt(genres, tier.id, TIER_ART[tier.id].ink);
    let image: Buffer;
    try {
      image = await shrink(await callOpenAi(prompt));
    } catch (error) {
      console.warn(`[Levels] Poster for ${userId} failed:`, (error as Error)?.message ?? error);
      // Nothing was made: give the month's slot back.
      await getRedis().decr(monthKey()).catch(() => undefined);
      return { ok: false, reason: "failed" };
    }
    await ListenerPoster.updateOne(
      { userId },
      { $set: { image, mime: "image/jpeg", genre: genres[0] ?? "mixed", level, createdAt: new Date() } },
      { upsert: true }
    ).exec();
    await ListenerProfile.updateOne({ userId }, { $set: { posterAt: new Date(), posterLevel: level }, $inc: { rev: 1 } }).exec();
    console.log(`[Levels] Poster made for ${userId} (level ${level}, ${genres.join("+") || "mixed"})`);
    return { ok: true, image };
  } finally {
    await getRedis().del(lockKey(userId)).catch(() => undefined);
  }
}

export async function readPoster(userId: string): Promise<Buffer | null> {
  const row = await ListenerPoster.findOne({ userId }).select({ image: 1 }).lean<{ image?: { buffer?: ArrayBuffer } | Buffer }>().exec();
  const image = row?.image;
  if (!image) return null;
  if (Buffer.isBuffer(image)) return image;
  // lean() hands back a BSON Binary.
  const bin = image as unknown as { buffer: Uint8Array };
  return bin.buffer ? Buffer.from(bin.buffer) : null;
}
