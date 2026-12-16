/**
 * Regenerates the listening-card asset pack (assets/profile/genres/*.webp and
 * tiers/*.webp) with the OpenAI Images API, from the prompts in
 * services/levels/art.ts. Raw PNGs go to --raw (kept outside the repo).
 *
 *   set -a; . ~/.secrets/openai.env; set +a
 *   npx ts-node --transpile-only scripts/levels/generateAssets.ts --raw ../music-bot-assets-src/profile/raw [--only genre:rock,tier:backstage] [--quality high] [--force]
 *
 * Existing raw files are reused unless --force. ~$0.25 per image at high.
 * The 2026-12-16 pack was made with gpt-image-2.6-sunburst at high quality.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { GENRE_ART, genrePanelPrompt, tierStampPrompt } from "../../services/levels/art";
import { type GenrePanel, TIERS } from "../../services/levels/logic";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const RAW = arg("raw") ?? "tmp-assets-raw";
const QUALITY = arg("quality") ?? "high";
const ONLY = new Set((arg("only") ?? "").split(",").filter(Boolean));
const FORCE = args.includes("--force");
const MODEL = process.env.LEVELS_ASSET_MODEL ?? "gpt-image-2.6-sunburst";
const OUT = join(__dirname, "..", "..", "assets", "profile");

interface Job {
  id: string;
  prompt: string;
  size: string;
  transparent: boolean;
  out: string;
  width: number;
  height: number;
}

const jobs: Job[] = [
  ...(Object.keys(GENRE_ART) as GenrePanel[]).map((panel) => ({
    id: `genre:${panel}`,
    prompt: genrePanelPrompt(panel),
    size: "1024x1536",
    transparent: false,
    out: join(OUT, "genres", `${panel}.webp`),
    width: 600,
    height: 900
  })),
  ...TIERS.map((tier) => ({
    id: `tier:${tier.id}`,
    prompt: tierStampPrompt(tier.id),
    size: "1024x1024",
    transparent: true,
    out: join(OUT, "tiers", `${tier.stamp}.webp`),
    width: 256,
    height: 256
  }))
].filter((job) => ONLY.size === 0 || ONLY.has(job.id));

async function generate(job: Job): Promise<Buffer> {
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      prompt: job.prompt,
      size: job.size,
      quality: QUALITY,
      n: 1,
      output_format: "png",
      ...(job.transparent ? { background: "transparent" } : {})
    })
  });
  const body = (await res.json()) as { data?: Array<{ b64_json?: string }>; error?: { message?: string } };
  const b64 = body.data?.[0]?.b64_json;
  if (!res.ok || !b64) throw new Error(`${job.id}: OpenAI ${res.status} ${body.error?.message ?? ""}`);
  return Buffer.from(b64, "base64");
}

async function toWebp(raw: Buffer, job: Job): Promise<Buffer> {
  const image = await loadImage(raw);
  const canvas = createCanvas(job.width, job.height);
  canvas.getContext("2d").drawImage(image, 0, 0, job.width, job.height);
  return canvas.encode("webp", job.transparent ? 90 : 86);
}

async function run(job: Job): Promise<void> {
  const rawPath = join(RAW, `${job.id.replace(":", "-")}.png`);
  let raw: Buffer;
  if (existsSync(rawPath) && !FORCE) {
    raw = readFileSync(rawPath);
  } else {
    raw = await generate(job);
    writeFileSync(rawPath, new Uint8Array(raw));
  }
  writeFileSync(job.out, new Uint8Array(await toWebp(raw, job)));
  console.log(`✓ ${job.id} -> ${job.out}`);
}

(async () => {
  if (!process.env.OPENAI_API_KEY && jobs.some((job) => FORCE || !existsSync(join(RAW, `${job.id.replace(":", "-")}.png`)))) {
    throw new Error("OPENAI_API_KEY is not set (see the header of this file).");
  }
  mkdirSync(RAW, { recursive: true });
  mkdirSync(join(OUT, "genres"), { recursive: true });
  mkdirSync(join(OUT, "tiers"), { recursive: true });
  // Five at a time: the Images API is slow per call, not per account.
  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map(run));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
