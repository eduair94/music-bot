import { isSameOrigin } from "@/lib/admin/guards";
import { setSkin } from "@/lib/pass";
import { sessionUserId } from "@/lib/releases";
import { isSkinId } from "../../../../../../shared/rewards";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Puts an unlocked skin on the signed-in person's listening card; `null` brings back the usual art. */
export async function PUT(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { skin?: unknown } | null;
  const skin = body?.skin;
  if (skin !== null && !isSkinId(skin)) return NextResponse.json({ error: "Unknown skin" }, { status: 400 });
  try {
    if (!(await setSkin(userId, skin))) return NextResponse.json({ error: "Locked skin" }, { status: 403 });
    return NextResponse.json({ skin });
  } catch (error) {
    console.error("[pass] skin:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  }
}
