import "server-only";
import { freshPreview } from "../../../../shared/previewPools";
import type { AudioRef } from "./engine";
import { getJson } from "./sources";

/**
 * Bytes the Activity plays or shows, fetched by the server so the client
 * never learns a preview's URL (anti-cheat) and Discord's proxy needs no
 * mapping per CDN: quiz previews (Deezer links re-signed first), song
 * covers and players' Discord avatars. A small in-process cache serves
 * every player of a round from one download.
 */

const AUDIO_MAX_BYTES = 4 * 1024 * 1024;
const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const CACHE_ENTRIES = 48;
const CACHE_TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export interface MediaBytes {
  body: ArrayBuffer;
  type: string;
}

const cache = new Map<string, { at: number; media: MediaBytes }>();

function remember(key: string, media: MediaBytes): MediaBytes {
  cache.delete(key);
  cache.set(key, { at: Date.now(), media });
  while (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
  return media;
}

function recall(key: string): MediaBytes | null {
  const hit = cache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_TTL_MS) return null;
  return hit.media;
}

async function download(url: string, accept: RegExp, max: number): Promise<MediaBytes | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  const type = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
  const length = Number(res.headers.get("content-length") ?? 0);
  if (!res.ok || !accept.test(type) || length > max) return null;
  const body = await res.arrayBuffer();
  return body.byteLength > 0 && body.byteLength <= max ? { body, type } : null;
}

/** A round's preview clip; null when the CDN failed. `key` identifies the round (match id + round). */
export async function roundAudio(key: string, ref: AudioRef): Promise<MediaBytes | null> {
  const hit = recall(`a:${key}`);
  if (hit) return hit;
  const url = await freshPreview({ id: key, title: "", artist: "", ...ref }, getJson);
  const media = await download(url, /^audio\//, AUDIO_MAX_BYTES).catch(() => null);
  return media ? remember(`a:${key}`, media) : null;
}

/** An image from an allowed CDN (a song cover, a Discord avatar); the caller checked the URL. */
export async function relayImage(url: string): Promise<MediaBytes | null> {
  const hit = recall(`i:${url}`);
  if (hit) return hit;
  const media = await download(url, /^image\//, IMAGE_MAX_BYTES).catch(() => null);
  return media ? remember(`i:${url}`, media) : null;
}
