/**
 * The assistant's Server-Sent Events contract: event types, the server-side
 * encoder and the chunk-tolerant parser the browser feeds `fetch` chunks into.
 *
 * Runs in the browser as well as on the server, so it uses nothing Node-only
 * and imports nothing.
 */

export type ErrorCode =
  | "disabled"
  | "rate_limited"
  | "budget_exhausted"
  | "busy"
  | "unavailable"
  | "timeout"
  | "invalid"
  | "upstream"
  | "aborted";

export type FinishReason = "end" | "budget" | "refusal" | "max_tokens" | "timeout" | "aborted" | "error";

export type AssistantEvent =
  | { type: "meta"; model: string }
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; label: string }
  /** `signIn`: the tool needs the visitor to sign in first (a neutral chip, not a failure). */
  | { type: "tool_result"; id: string; ok: boolean; summary: string; signIn?: true }
  | { type: "navigate"; path: string }
  | { type: "confirm"; id: string; title: string; lines: string[]; token: string; expiresAt: number }
  | { type: "signin"; reason: string }
  | { type: "done"; finishReason: FinishReason; usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number } }
  | { type: "error"; code: ErrorCode; message: string; retryAfterSec?: number };

const EVENT_TYPES: ReadonlySet<string> = new Set<AssistantEvent["type"]>([
  "meta",
  "text",
  "tool_call",
  "tool_result",
  "navigate",
  "confirm",
  "signin",
  "done",
  "error",
]);

/** One frame: `event: <type>`, one `data:` line holding the JSON of the other fields, a blank line. */
export function encodeEvent(event: AssistantEvent): string {
  const { type, ...rest } = event;
  // JSON.stringify escapes every newline, so the payload is always a single data line.
  return `event: ${type}\ndata: ${JSON.stringify(rest)}\n\n`;
}

/** Comment frame sent every 15 s so proxies keep the connection open; the parser ignores it. */
export const HEARTBEAT = ": ping\n\n";

function parseFrame(frame: string): AssistantEvent | null {
  let name = "";
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") name = value;
    else if (field === "data") data.push(value);
  }
  if (!EVENT_TYPES.has(name) || data.length === 0) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(data.join("\n"));
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  // The event name is authoritative, whatever the payload claims.
  return { ...(payload as object), type: name } as AssistantEvent;
}

/**
 * Returns a function to feed raw text chunks into. Frames may be split across
 * chunks at any byte; a frame is emitted only once its blank line has arrived.
 * Comments, unknown event types and frames with unusable payloads are skipped.
 */
export function createSseParser(onEvent: (event: AssistantEvent) => void): (chunk: string) => void {
  let buffer = "";
  return (chunk) => {
    buffer += chunk;
    // A trailing CR may be the first half of a CRLF split across chunks: hold it back.
    const held = buffer.endsWith("\r") ? "\r" : "";
    const text = (held ? buffer.slice(0, -1) : buffer).replace(/\r\n?/g, "\n");

    const frames: string[] = [];
    let start = 0;
    for (let end = text.indexOf("\n\n"); end !== -1; end = text.indexOf("\n\n", start)) {
      frames.push(text.slice(start, end));
      start = end + 2;
    }
    // Commit the remainder before dispatching so a throwing consumer cannot make a frame replay.
    buffer = text.slice(start) + held;

    for (const frame of frames) {
      const event = parseFrame(frame);
      if (event) onEvent(event);
    }
  };
}
