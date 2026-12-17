"use client";

import type { RoomAction, RoomView } from "@/lib/activity/types";

/**
 * The Activity's calls to its API. Paths are root-relative: inside Discord the
 * page lives at the proxy's root and `/api/activity/...` maps one to one to the
 * site (lib/activity/launch.ts), and in a plain browser they are the site's own.
 * Every call after sign-in carries the session as a bearer token.
 */

export class ActivityApiError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
  }
}

export interface SignedIn {
  token: string;
  accessToken: string | null;
  user: { id: string; name: string; avatar: string | null };
}

async function request<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      cache: "no-store",
      headers: {
        ...(rest.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    throw new ActivityApiError("network", 0);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ActivityApiError(body?.error ?? "server", res.status);
  }
  return (await res.json()) as T;
}

export function signIn(body: { code: string } | { dev: { slot: number } }): Promise<SignedIn> {
  return request("/api/activity/session", { method: "POST", body: JSON.stringify(body) });
}

const roomPath = (instanceId: string) => `/api/activity/rooms/${encodeURIComponent(instanceId)}`;

export function joinRoom(token: string, instanceId: string): Promise<RoomView> {
  return request(roomPath(instanceId), { method: "POST", token });
}

/** Long poll: answers once the room moves past `since` (or after ~20 s). */
export function pollRoom(token: string, instanceId: string, since: number, signal: AbortSignal): Promise<RoomView> {
  return request(`${roomPath(instanceId)}?since=${since}`, { token, signal });
}

export function act(token: string, instanceId: string, action: RoomAction): Promise<RoomView> {
  return request(`${roomPath(instanceId)}/action`, { method: "POST", token, body: JSON.stringify(action) });
}

/** A quiz round's preview clip, as an object URL the caller revokes. */
export async function roundAudio(token: string, instanceId: string, matchId: string, round: number, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${roomPath(instanceId)}/audio?m=${encodeURIComponent(matchId)}&r=${round}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (!res.ok) throw new ActivityApiError("no_audio", res.status);
  return URL.createObjectURL(await res.blob());
}

/** A player's Discord avatar through our own origin (Discord's proxy blocks other hosts). */
export function avatarPath(userId: string, hash: string | null): string | null {
  if (!hash || !/^\d{15,25}$/.test(userId)) return null;
  return `/api/activity/avatar?${new URLSearchParams({ u: userId, h: hash })}`;
}
