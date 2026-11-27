import { isSameOrigin } from "@/lib/admin/guards";
import { enqueueReleaseJob, sessionUserId } from "@/lib/releases";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Ask the bot to send a test notification to each of the user's browsers. */
export async function POST(request: Request) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const userId = await sessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await enqueueReleaseJob("push_test", userId));
}
