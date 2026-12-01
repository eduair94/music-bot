/**
 * `POST /api/assistant/confirm`: runs the action a Confirm card stands for.
 *
 * The token carries the exact tool, arguments and member the card was made
 * for. Order matters: who is asking, the signature and expiry, that it is the
 * same member, then the single-use burn (so a replay can never run twice),
 * then the tool's own `prepare` again (the server's rules or the queue may
 * have changed since the card was shown) and only then `execute`, with the
 * arguments that were signed, never ones the re-check derives.
 *
 * Pure: the tool dependencies, key, jti store and clock are injected; no
 * `server-only`, no `@/` imports.
 */

import { verifyConfirm, type JtiStore } from "./confirm-token";
import { getTool } from "./tools/registry";
import type { ToolContext, ToolDeps, ToolResult } from "./tools/types";

export type ConfirmResponse =
  | { status: 200; body: { ok: true; message: string } }
  | { status: 400 | 401 | 403 | 409; body: { ok: false; error: string; message: string } };

/** How long a burnt jti is remembered; longer than the token lives. */
const JTI_TTL_SEC = 600;

const NOT_VALID = "This confirmation is not valid. Ask again.";

const refuse = (status: 400 | 401 | 403 | 409, error: string, message: string): ConfirmResponse => ({ status, body: { ok: false, error, message } });

/** A tool's "no", as the HTTP answer: a permission or membership problem is 403, a lost session 401, the rest 400. */
function refusal(result: ToolResult): ConfirmResponse {
  const error = result.error ?? "failed";
  if (error === "not_allowed" || error === "not_in_server") return refuse(403, error, result.summary);
  if (error === "sign_in_required") return refuse(401, error, "Sign in with Discord again, then ask again.");
  return refuse(400, error, result.summary);
}

const isResult = (value: object): value is ToolResult => !("card" in value);

export async function handleConfirm(
  input: { token: unknown; user: { id: string; name: string } | null },
  deps: { key: Buffer; jti: JtiStore; tools: ToolDeps; now?: number },
): Promise<ConfirmResponse> {
  const { user } = input;
  if (!user) return refuse(401, "sign_in_required", "Sign in with Discord to confirm this.");

  const verified = verifyConfirm(typeof input.token === "string" ? input.token : "", deps.key, deps.now ?? Date.now());
  if (!verified.ok) {
    return verified.error === "expired" ? refuse(400, "expired", "This confirmation expired. Ask again.") : refuse(400, verified.error, NOT_VALID);
  }
  const { payload } = verified;
  // Checked before the burn, so another account trying it does not use it up for its owner.
  if (payload.userId !== user.id) return refuse(403, "forbidden", "This confirmation belongs to another account.");
  if (!(await deps.jti.consume(payload.jti, JTI_TTL_SEC))) return refuse(409, "already_confirmed", "Already confirmed.");

  const tool = getTool(payload.tool);
  if (!tool?.prepare) return refuse(400, "invalid", NOT_VALID);
  const parsed = tool.parse(payload.args);
  if (!parsed.ok) return refuse(400, "invalid", NOT_VALID);
  const args = parsed.value;
  const needsConfirm = tool.needsConfirm ? tool.needsConfirm(args) : tool.kind === "confirm";
  if (!needsConfirm) return refuse(400, "invalid", NOT_VALID);

  // Nothing streams back from here; the action's outcome is the HTTP answer.
  const ctx: ToolContext = { user, currentGuildId: null, emit: () => {}, signal: new AbortController().signal };
  try {
    const recheck = await tool.prepare(args, ctx, deps.tools);
    if (isResult(recheck)) return refusal(recheck);
    const result = await tool.execute(args, ctx, deps.tools);
    return result.ok ? { status: 200, body: { ok: true, message: result.summary } } : refusal(result);
  } catch (error) {
    // The tool name and error name only: the arguments and message may hold what the visitor typed.
    console.warn(`[assistant] confirmed ${tool.name} failed:`, error instanceof Error ? error.name : typeof error);
    return refuse(400, "failed", "Something went wrong. Ask again.");
  }
}
