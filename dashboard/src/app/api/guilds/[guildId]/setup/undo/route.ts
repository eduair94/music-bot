import { isSameOrigin } from "@/lib/admin/guards";
import { getGuildAccess, requireGroup } from "@/lib/guild-access";
import { undoQuickSetup } from "@/lib/quick-setup";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ guildId: string }>;
}

const REFUSALS = {
  none: "There is no setup to undo",
  expired: "This setup can no longer be undone: more than 7 days have passed"
} as const;

/**
 * Undo the last quick setup (settings group): restores what it replaced, one
 * level deep, within 7 days. 409 `{ error, reason }` when there is nothing to
 * undo (`none`) or the window passed (`expired`).
 */
export async function POST(request: Request, { params }: RouteContext) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;
  const denied = requireGroup(access, "settings");
  if (denied) return denied;

  try {
    const result = await undoQuickSetup(access);
    if (!result.ok) return NextResponse.json({ error: REFUSALS[result.reason], reason: result.reason }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[setup] Undo failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
