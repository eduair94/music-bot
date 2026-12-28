import "server-only";
import { unstable_cache } from "next/cache";
import { toTrustpilotPage, TRUSTPILOT_DOMAIN, type TrustpilotPage } from "./trustpilot-shape";
import { withTimeout } from "./with-timeout";

/*
 * This site's page on Trustpilot, through the owner's reader. Same rules as
 * public-stats: the read is bounded by a short timeout and never throws.
 *
 * What the reader says is cached, "there is no page" (404) included, so the
 * section leaves if the page does. A failed read throws inside the cache, which
 * keeps the last good answer; with none yet the section stays out.
 */

const READER = process.env.TRUSTPILOT_READER_URL || "https://trustpilot.digitalshopuy.com";
const TIMEOUT_MS = 4000;
/** A render waits less than the read may take: a slower answer goes to the cache and serves the next one. */
const PATIENCE_MS = 1500;
const FRESH_SECONDS = 6 * 60 * 60;
/** After a failure with nothing cached, renders (one a minute per language) don't ask again for this long. */
const RETRY_MS = 10 * 60_000;

async function read(): Promise<TrustpilotPage | null> {
  const res = await fetch(`${READER}/trustpilot/feedbacks/filtered?domain=${TRUSTPILOT_DOMAIN}`, {
    headers: { Accept: "application/json", "User-Agent": "bypass-site" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const page = toTrustpilotPage(await res.json());
  if (!page) throw new Error("not a Trustpilot page");
  return page;
}

const cached = unstable_cache(read, ["trustpilot-page", TRUSTPILOT_DOMAIN], { revalidate: FRESH_SECONDS });

let retryAt = 0;
/** What the last read said, for the renders that stop waiting: Next gives its stale copy only once the new read fails. */
let last: TrustpilotPage | null = null;

/** The page and its latest reviews; null while the domain has none or nothing could be read yet. */
export async function getTrustpilotPage(): Promise<TrustpilotPage | null> {
  if (Date.now() < retryAt) return last;
  const reading = cached().then(
    (page) => {
      last = page;
    },
    (error: unknown) => {
      retryAt = Date.now() + RETRY_MS;
      console.warn("[trustpilot] read failed:", error instanceof Error ? error.message : error);
    },
  );
  await withTimeout(reading, PATIENCE_MS);
  return last;
}
