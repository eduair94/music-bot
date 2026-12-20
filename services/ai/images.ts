/**
 * Image generation for the bot and its scripts: OpenAI first, Venice last
 * (owner rule 2026-12-20: Venice is always the last provider tried). A
 * provider is used only when its key is set:
 *   OPENAI_API_KEY  (model: OPENAI_IMAGE_MODEL, default gpt-image-2.6-sunburst)
 *   VENICE_API_KEY  (model: VENICE_IMAGE_MODEL, default gpt-image-2-6-sunburst)
 * Venice serves the same GPT Image model the asset pack was made with, so both
 * routes print the same look. Any OpenAI failure (HTTP error, moderation
 * block, timeout, no image) moves on to Venice; a Venice image that Venice
 * blurred or flagged counts as a failure too. Higgsfield (second in the
 * owner's image order) has no server-side key, so it is not wired.
 */

export type ImageQuality = "low" | "medium" | "high";

export interface ImageRequest {
  prompt: string;
  /** Pixel size asked of OpenAI; Venice gets the same aspect ratio at its 1K tier. */
  width: number;
  height: number;
  quality?: ImageQuality;
  format?: "jpeg" | "png" | "webp";
  /** Alpha background; needs png or webp. */
  transparent?: boolean;
  /** Per provider. */
  timeoutMs?: number;
}

export interface ImageResult {
  image: Buffer;
  provider: "venice" | "openai";
  model: string;
}

interface Provider {
  name: ImageResult["provider"];
  model: string;
  call(req: ImageRequest, signal: AbortSignal): Promise<Buffer>;
}

const env = (name: string) => process.env[name]?.trim() || "";

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** 1024x1536 -> "2:3". */
export function aspectRatio(width: number, height: number): string {
  const d = gcd(width, height);
  return `${width / d}:${height / d}`;
}

const venice: () => Provider = () => ({
  name: "venice",
  model: env("VENICE_IMAGE_MODEL") || "gpt-image-2-6-sunburst",
  async call(req, signal) {
    const res = await fetch("https://api.venice.ai/api/v1/image/generate", {
      method: "POST",
      headers: { authorization: `Bearer ${env("VENICE_API_KEY")}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        prompt: req.prompt,
        resolution: "1K",
        aspect_ratio: aspectRatio(req.width, req.height),
        format: req.format ?? "jpeg",
        hide_watermark: true,
        safe_mode: true,
        ...(req.quality ? { quality: req.quality } : {}),
        ...(req.transparent ? { transparent_background: true } : {})
      }),
      signal
    });
    const body = (await res.json().catch(() => null)) as { images?: string[]; error?: string; details?: unknown } | null;
    const b64 = body?.images?.[0];
    if (!res.ok || !b64) throw new Error(`Venice ${res.status}: ${body?.error ?? "no image"}`);
    if (res.headers.get("x-venice-is-content-violation") === "true" || res.headers.get("x-venice-is-blurred") === "true") {
      throw new Error("Venice returned a blurred or flagged image");
    }
    return Buffer.from(b64, "base64");
  }
});

const openai: () => Provider = () => ({
  name: "openai",
  model: env("OPENAI_IMAGE_MODEL") || "gpt-image-2.6-sunburst",
  async call(req, signal) {
    const res = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { authorization: `Bearer ${env("OPENAI_API_KEY")}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        prompt: req.prompt,
        size: `${req.width}x${req.height}`,
        n: 1,
        output_format: req.format ?? "jpeg",
        ...(req.quality ? { quality: req.quality } : {}),
        ...(req.transparent ? { background: "transparent" } : {})
      }),
      signal
    });
    const body = (await res.json().catch(() => null)) as { data?: Array<{ b64_json?: string }>; error?: { message?: string } } | null;
    const b64 = body?.data?.[0]?.b64_json;
    if (!res.ok || !b64) throw new Error(`OpenAI ${res.status}: ${body?.error?.message ?? "no image"}`);
    return Buffer.from(b64, "base64");
  }
});

/** Providers with a key, in the order they are tried. Venice always last. */
export function imageProviders(): Provider[] {
  const list: Provider[] = [];
  if (env("OPENAI_API_KEY")) list.push(openai());
  if (env("VENICE_API_KEY")) list.push(venice());
  return list;
}

export const imagesConfigured = (): boolean => imageProviders().length > 0;

/** One image from the first provider that answers; throws with every provider's error when none does. */
export async function generateImage(req: ImageRequest): Promise<ImageResult> {
  const providers = imageProviders();
  if (providers.length === 0) throw new Error("No image provider configured (OPENAI_API_KEY or VENICE_API_KEY)");
  const errors: string[] = [];
  for (const provider of providers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), req.timeoutMs ?? 120_000);
    try {
      const image = await provider.call(req, controller.signal);
      if (errors.length) console.warn(`[Images] ${provider.name} answered after: ${errors.join("; ")}`);
      return { image, provider: provider.name, model: provider.model };
    } catch (error) {
      errors.push(`${provider.name}: ${(error as Error)?.message ?? error}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(errors.join("; "));
}
