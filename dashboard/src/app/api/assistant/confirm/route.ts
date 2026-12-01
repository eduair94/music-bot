import { auth } from "@/auth";
import { isSameOrigin } from "@/lib/admin/guards";
import { handleConfirm } from "@/lib/assistant/confirm-handler";
import { assistantRuntime, toolDepsFor } from "@/lib/assistant/server-deps";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

function refused(status: number, error: string, message: string) {
  return NextResponse.json({ ok: false, error, message }, { status, headers: NO_STORE });
}

/**
 * POST /api/assistant/confirm `{ token }` — runs the action a Confirm card
 * stands for, once, as the signed-in member it was signed for, after checking
 * the server's rules again (confirm-handler.ts).
 */
export async function POST(request: Request) {
  const rt = assistantRuntime();
  if (!rt.config.enabled) return refused(503, "disabled", "The assistant is turned off right now.");
  if (!isSameOrigin(request.headers, request.headers.get("host"))) return refused(403, "forbidden", "Cross-origin request rejected");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refused(400, "invalid", "The request body must be JSON.");
  }
  const token = typeof body === "object" && body !== null ? (body as { token?: unknown }).token : undefined;

  const session = await auth();
  const discordId = session?.user?.discordId;
  const user = discordId ? { id: discordId, name: session.user.name ?? "" } : null;

  const { status, body: answer } = await handleConfirm({ token, user }, { key: rt.key, jti: rt.jti, tools: toolDepsFor(session) });
  return NextResponse.json(answer, { status, headers: NO_STORE });
}
