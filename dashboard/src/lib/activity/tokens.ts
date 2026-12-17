import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed values of the games Activity (HMAC-SHA256 with the site's secret):
 *
 * - session tokens: who a request comes from, after Discord's OAuth. Sent as
 *   `Authorization: Bearer`, never a cookie (Activity cookies need
 *   SameSite=None + Partitioned under Discord's proxy, and buy nothing here);
 * - media links: a CDN image the server agreed to relay (covers), so the media
 *   route is not an open proxy.
 */

export interface ActivityUser {
  id: string;
  name: string;
  avatar: string | null;
}

interface SessionPayload {
  u: string;
  n: string;
  a: string | null;
  /** Expiry, ms since epoch. */
  e: number;
}

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

function mac(secret: string, purpose: string, data: string): string {
  return createHmac("sha256", secret).update(`${purpose}:${data}`).digest("base64url");
}

function sameMac(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function signSession(user: ActivityUser, secret: string, now: number): string {
  const payload: SessionPayload = { u: user.id, n: user.name, a: user.avatar, e: now + SESSION_TTL_MS };
  const body = b64(JSON.stringify(payload));
  return `${body}.${mac(secret, "session", body)}`;
}

/** The user a session token names, or null when it is forged, malformed or expired. */
export function readSession(token: string | null | undefined, secret: string, now: number): ActivityUser | null {
  if (!token || !secret) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined || !sameMac(signature, mac(secret, "session", body))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (typeof payload.u !== "string" || !/^\d{15,25}$|^dev-\d{1,6}$/.test(payload.u)) return null;
    if (typeof payload.e !== "number" || payload.e < now) return null;
    return { id: payload.u, name: String(payload.n ?? "").slice(0, 64), avatar: typeof payload.a === "string" ? payload.a : null };
  } catch {
    return null;
  }
}

/** CDNs whose images the Activity shows (song covers). */
const MEDIA_HOSTS = [/^i\.scdn\.co$/, /^is\d+-ssl\.mzstatic\.com$/, /^(?:e-)?cdns?-images\.dzcdn\.net$/];

export function isAllowedMediaUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.port && MEDIA_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

/** Path of the media route that relays this image, or null for a URL it would refuse. */
export function mediaPath(raw: string | null | undefined, secret: string): string | null {
  if (!raw || !isAllowedMediaUrl(raw)) return null;
  const u = b64(raw);
  return `/api/activity/media?${new URLSearchParams({ u, s: mac(secret, "media", u).slice(0, 22) })}`;
}

/** The image URL a media link carries, when its signature holds and its host is allowed. */
export function readMediaLink(u: string | null, s: string | null, secret: string): string | null {
  if (!u || !s || !secret || !sameMac(s, mac(secret, "media", u).slice(0, 22))) return null;
  const raw = Buffer.from(u, "base64url").toString("utf8");
  return isAllowedMediaUrl(raw) ? raw : null;
}
