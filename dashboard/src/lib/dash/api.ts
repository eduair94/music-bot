"use client";

import type { CommandResult } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public reason?: string,
    /** The JSON the server sent with the error, when there was one. */
    public body?: unknown,
    /** The server gave no reason: `message` is the generic English fallback ("Request failed (502)"). */
    public generic = false,
  ) {
    super(message);
  }
}

/**
 * A copy of `e` whose generic fallback message is replaced by `describe(status)`
 * (a translated "Request failed" from the caller); server reasons and other errors pass through.
 */
export function describeApiError(e: unknown, describe: (status: number) => string): unknown {
  if (!(e instanceof ApiError) || !e.generic) return e;
  return new ApiError(describe(e.status), e.status, e.reason, e.body);
}

/** JSON fetch against /api/guilds/:id/<path>; throws ApiError with the server's reason. */
export async function guildApi<T>(guildId: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/guilds/${guildId}/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const b = (body ?? {}) as { error?: string; reason?: string };
    const message = b.reason || b.error;
    throw new ApiError(message || `Request failed (${res.status})`, res.status, b.reason, body ?? undefined, !message);
  }
  return body as T;
}

/** `describe` (optional) words the error when the server gave no reason, e.g. a translated "Request failed (502)". */
export async function postCommand(
  guildId: string,
  instance: number,
  command: string,
  params: Record<string, unknown> = {},
  describe?: (status: number) => string,
): Promise<CommandResult> {
  try {
    return await guildApi<CommandResult>(guildId, "commands", {
      method: "POST",
      body: JSON.stringify({ command, params, instance }),
    });
  } catch (e) {
    const err = (describe ? describeApiError(e, describe) : e) as ApiError;
    return { success: false, error: err.message, reason: err.reason };
  }
}
