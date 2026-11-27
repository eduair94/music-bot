import { isSameOrigin } from "@/lib/admin/guards";
import { getGuildAccess, requireGroup } from "@/lib/guild-access";
import { enqueueReleaseJob } from "@/lib/releases";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ guildId: string }>;
}

/** Ask the bot to post a test card in the feed channel (settings rule). */
export async function POST(request: Request, { params }: RouteContext) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;
  const denied = requireGroup(access, "settings");
  if (denied) return denied;
  return NextResponse.json(await enqueueReleaseJob("feed_test", access.userId, guildId));
}
