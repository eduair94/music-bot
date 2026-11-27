import { isPushEndpointAllowed, parseArtistRef, sanitizeFilters, type ArtistSummary, type ReleaseFilters } from "../../../shared/releases";

/**
 * Request body parsing for the release alert routes. Pure (no I/O) so it can
 * be unit tested; null = reject with 400.
 */

const SNOWFLAKE = /^\d{15,25}$/;
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

function obj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** `PushSubscription.toJSON()` from the browser. */
export function parsePushSubscription(body: unknown): PushSubscriptionInput | null {
  const o = obj(body);
  const keys = obj(o?.keys);
  const endpoint = typeof o?.endpoint === "string" ? o.endpoint : "";
  const p256dh = typeof keys?.p256dh === "string" ? keys.p256dh : "";
  const auth = typeof keys?.auth === "string" ? keys.auth : "";
  if (!endpoint || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) return null;
  // The bot POSTs to this URL: only real browser push services.
  if (!isPushEndpointAllowed(endpoint)) return null;
  if (!B64URL.test(p256dh) || !B64URL.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

export type PrefsPatch = Partial<{ dm: boolean; push: boolean; digestThreshold: number }>;

export function parsePrefsPatch(body: unknown): PrefsPatch | null {
  const o = obj(body);
  if (!o) return null;
  const out: PrefsPatch = {};
  for (const key of ["dm", "push"] as const) {
    if (key in o) {
      if (typeof o[key] !== "boolean") return null;
      out[key] = o[key] as boolean;
    }
  }
  if ("digestThreshold" in o) {
    const n = Number(o.digestThreshold);
    if (!Number.isFinite(n)) return null;
    out.digestThreshold = Math.min(20, Math.max(2, Math.round(n)));
  }
  return Object.keys(out).length ? out : null;
}

export function parseFollowBody(body: unknown): { artistId: string; filters?: ReleaseFilters } | null {
  const o = obj(body);
  const artistId = typeof o?.artist === "string" ? parseArtistRef(o.artist) : null;
  if (!artistId) return null;
  return o?.filters !== undefined ? { artistId, filters: sanitizeFilters(o.filters) } : { artistId };
}

export type FeedPatch = Partial<{ channelId: string | null; roleId: string | null; enabled: boolean; follow: string; unfollow: string }>;

/** PUT /api/guilds/:id/releases. Channel/role must still be checked against the guild. */
export function parseFeedPatch(body: unknown): FeedPatch | null {
  const o = obj(body);
  if (!o) return null;
  const out: FeedPatch = {};
  for (const key of ["channelId", "roleId"] as const) {
    if (key in o) {
      const v = o[key];
      if (v === null) out[key] = null;
      else if (typeof v === "string" && SNOWFLAKE.test(v)) out[key] = v;
      else return null;
    }
  }
  if ("enabled" in o) {
    if (typeof o.enabled !== "boolean") return null;
    out.enabled = o.enabled;
  }
  for (const key of ["follow", "unfollow"] as const) {
    if (key in o) {
      const id = typeof o[key] === "string" ? parseArtistRef(o[key] as string) : null;
      if (!id) return null;
      out[key] = id;
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Search box input: a pasted Spotify artist link is looked up, anything else searched as text. */
export async function resolveArtistQuery(
  q: string,
  deps: { search: (q: string) => Promise<ArtistSummary[]>; lookup: (id: string) => Promise<ArtistSummary | null> }
): Promise<ArtistSummary[]> {
  const id = parseArtistRef(q);
  if (!id) return deps.search(q);
  const artist = await deps.lookup(id);
  return artist ? [artist] : [];
}

/** Why a ping role won't ping, or null. Bypass needs a mentionable role (or the Mention Everyone permission). */
export function pingWarning(role: { mentionable?: boolean; name: string } | undefined): string | null {
  if (!role || role.mentionable !== false) return null;
  return `Bypass can't ping @${role.name}: make the role mentionable (Server Settings → Roles), or give Bypass the Mention Everyone permission.`;
}
