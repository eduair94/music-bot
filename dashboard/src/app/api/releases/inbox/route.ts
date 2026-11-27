import { inbox, sessionUserId } from "@/lib/releases";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Releases delivered to the signed-in user in the last 90 days. */
export async function GET(request: Request) {
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limit = Math.min(100, Math.max(1, Number(new URL(request.url).searchParams.get("limit")) || 50));
  return NextResponse.json({ items: await inbox(userId, limit) });
}
