import { isSameOrigin } from "@/lib/admin/guards";
import { getPrefs, pushSubscriptionCount, sessionUserId, updatePrefs } from "@/lib/releases";
import { parsePrefsPatch } from "@/lib/releases-input";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [prefs, browsers] = await Promise.all([getPrefs(userId), pushSubscriptionCount(userId)]);
  return NextResponse.json({ ...prefs, browsers, pushConfigured: Boolean(process.env.VAPID_PUBLIC_KEY?.trim()) });
}

export async function PATCH(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let raw: unknown = null;
  try {
    raw = await request.json();
  } catch {
    raw = null;
  }
  const patch = parsePrefsPatch(raw);
  if (!patch) return NextResponse.json({ error: "Invalid settings" }, { status: 400 });
  return NextResponse.json(await updatePrefs(userId, patch));
}
