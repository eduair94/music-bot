import { SITE_URL } from "../../shared/links";

const TIMEOUT_MS = 10_000;

/** JSON of a public route of our own site; null, with a line in the log, when it does not answer well (a deploy, Cloudflare): the next round asks again. */
export async function siteJson<T>(path: `/api/public/${string}`): Promise<T | null> {
  try {
    const response = await fetch(`${SITE_URL}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } catch (error) {
    console.warn(`[HQ] ${path} not read:`, (error as Error)?.message ?? error);
    return null;
  }
}
