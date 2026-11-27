import { isSameOrigin } from "@/lib/admin/guards";
import { deletePushSubscription, savePushSubscription, sessionUserId } from "@/lib/releases";
import { parsePushSubscription } from "@/lib/releases-input";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

async function readBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** Store this browser's push subscription (body = PushSubscription.toJSON()). */
export async function POST(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sub = parsePushSubscription(await readBody(request));
  if (!sub) return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
  await savePushSubscription(userId, sub, request.headers.get("user-agent"));
  return NextResponse.json({ ok: true });
}

/** Forget one of the user's browsers: `{ endpoint }`. */
export async function DELETE(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = (await readBody(request)) as { endpoint?: unknown } | null;
  if (!b || typeof b.endpoint !== "string" || b.endpoint.length > 1000) return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 });
  await deletePushSubscription(userId, b.endpoint);
  return NextResponse.json({ ok: true });
}
