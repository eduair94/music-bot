/**
 * Purges this site's pages from Cloudflare's edge cache when the server boots.
 *
 * The landing pages are cached at the edge for a day (Cloudflare cache rule
 * "music-bot landing HTML"), so after a deploy the edge would keep serving
 * HTML that points at the previous build's CSS/JS chunks, which the new
 * container no longer has. Purging on boot makes every deploy clean itself up.
 *
 * Needs CLOUDFLARE_PURGE_TOKEN (Zone.Cache Purge on the zone only) and
 * CLOUDFLARE_ZONE_ID; without them it does nothing.
 */

import { SITE_URL as PUBLIC_SITE_URL } from "../../../shared/links";

const DEFAULT_HOST = new URL(PUBLIC_SITE_URL).host;

export type PurgeEnv = Record<string, string | undefined> & {
  CLOUDFLARE_PURGE_TOKEN?: string;
  CLOUDFLARE_ZONE_ID?: string;
  CLOUDFLARE_PURGE_HOST?: string;
};

export function purgeRequest(env: PurgeEnv): { url: string; init: RequestInit } | null {
  const token = env.CLOUDFLARE_PURGE_TOKEN?.trim();
  const zone = env.CLOUDFLARE_ZONE_ID?.trim();
  if (!token || !zone) return null;
  return {
    url: `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zone)}/purge_cache`,
    init: {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ hosts: [env.CLOUDFLARE_PURGE_HOST?.trim() || DEFAULT_HOST] }),
    },
  };
}

/** Fire-and-forget: waits for the server to be listening, then purges (one retry). Never throws. */
export function purgeEdgeCacheOnBoot(env: PurgeEnv = process.env, delayMs = 5_000): void {
  const req = purgeRequest(env);
  if (!req) return;
  const attempt = async (left: number): Promise<void> => {
    try {
      const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(10_000) });
      const body = (await res.json().catch(() => null)) as { success?: boolean } | null;
      if (res.ok && body?.success) {
        console.info("[cdn] purged edge cache for this host");
        return;
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      if (left > 0) {
        setTimeout(() => void attempt(left - 1), 15_000).unref?.();
        return;
      }
      console.warn("[cdn] edge cache purge failed:", e instanceof Error ? e.message : e);
    }
  };
  setTimeout(() => void attempt(1), delayMs).unref?.();
}
