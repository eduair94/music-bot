import { isSameOrigin } from "@/lib/admin/guards";
import { getGuildAccess, requireGroup } from "@/lib/guild-access";
import { applyQuickSetup, parseSetupBody, readSetupState, setupParseContext } from "@/lib/quick-setup";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ guildId: string }>;
}

/**
 * What the setup wizard, the checklist and Settings need: the roles with their
 * member counts, the channels the bot can post in, the last setup and whether
 * it can still be undone, and `canApply`. Readable by any member of the
 * server; roles, channels and counts are looked up (and returned) only for
 * members who can apply.
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;

  try {
    return NextResponse.json(await readSetupState(access));
  } catch (error) {
    console.error("[setup] Could not read the setup state:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * Apply a preset (settings group). Body: `{ preset, language, djRoleId?, textChannel? }`.
 * One write; applying the same choices again changes nothing (`noop: true`).
 * The bot drops its cached copy right away (Redis `bypass:settings`).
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const parsed = parseSetupBody(body, await setupParseContext(access));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const result = await applyQuickSetup(access, parsed.input);
    return NextResponse.json(result);
  } catch (error) {
    console.error("[setup] Apply failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
