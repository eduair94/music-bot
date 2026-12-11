/**
 * Server-side Sentry reporting without the SDK: one envelope POST per error.
 * Called from instrumentation.ts `onRequestError` (Next.js 15).
 */
import { parseDsn, SENTRY_DSN } from "./sentry";

export interface RequestContext {
  path: string;
  method: string;
  routerKind?: string;
  routePath?: string;
  routeType?: string;
}

interface Frame {
  function?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

/** V8 stack lines → Sentry frames, oldest call first (Sentry's order). */
export function parseStack(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(1, 40)) {
    const m = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    const filename = m[2];
    frames.push({
      function: m[1] || "<anonymous>",
      filename,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !filename.includes("node_modules") && !filename.startsWith("node:"),
    });
  }
  return frames.reverse();
}

const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

/** The Sentry event for an error thrown while serving `ctx`. */
export function buildEvent(error: unknown, ctx: RequestContext, now = new Date()) {
  const err = error instanceof Error ? error : new Error(String(error));
  const digest = (err as Error & { digest?: string }).digest;
  return {
    event_id: hex(16),
    timestamp: now.toISOString(),
    platform: "node",
    level: "error",
    environment: process.env.NODE_ENV ?? "production",
    ...(process.env.SENTRY_RELEASE ? { release: process.env.SENTRY_RELEASE } : {}),
    server_name: "bypass-dashboard",
    // The path only: query strings can carry tokens (OAuth callbacks).
    transaction: ctx.routePath ?? ctx.path.split("?")[0],
    request: { method: ctx.method, url: ctx.path.split("?")[0] },
    tags: {
      runtime: "nodejs",
      router_kind: ctx.routerKind ?? "",
      route_type: ctx.routeType ?? "",
      ...(digest ? { digest } : {}),
    },
    exception: {
      values: [{ type: err.name || "Error", value: err.message.slice(0, 1000), stacktrace: { frames: parseStack(err.stack) } }],
    },
  };
}

/** Send one error to Sentry. Never throws; gives up after 2 s. */
export async function reportServerError(error: unknown, ctx: RequestContext): Promise<void> {
  const dsn = parseDsn(SENTRY_DSN);
  if (!dsn) return;
  const event = buildEvent(error, ctx);
  const envelope = [
    JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), dsn: SENTRY_DSN }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
  try {
    await fetch(`https://${dsn.host}/api/${dsn.projectId}/envelope/?sentry_key=${dsn.publicKey}&sentry_version=7`, {
      method: "POST",
      headers: { "content-type": "application/x-sentry-envelope" },
      body: envelope,
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    /* reporting must never take the page down */
  }
}
