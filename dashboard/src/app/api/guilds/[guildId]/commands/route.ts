import { isSameOrigin } from "@/lib/admin/guards";
import { DASHBOARD_COMMANDS } from "@/lib/dashboard-commands";
import { getGuildAccess } from "@/lib/guild-access";
import { BotCommand } from "@/lib/models/BotCommand";
import { connectToDatabase } from "@/lib/mongodb";
import { runDashboardCommand } from "@/lib/run-dashboard-command";
import { NextResponse } from "next/server";
import { FLEET_MAX_INSTANCES, parseInstance } from "../../../../../../../shared/fleet";

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ guildId: string }>;
}

/** Error body in the command response shape (`error` kept for older clients). */
function refused(message: string, status: number) {
  return NextResponse.json({ success: false, message, error: message }, { status });
}

// POST a new command to the bot
export async function POST(request: Request, { params }: RouteContext) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;

  let body: { command?: unknown; params?: unknown; instance?: unknown };
  try {
    body = await request.json();
  } catch {
    return refused("Invalid JSON", 400);
  }

  const command = typeof body.command === "string" ? body.command : "";
  if (!DASHBOARD_COMMANDS.has(command)) return refused("Invalid command", 400);

  let instance: number | undefined;
  if (body.instance !== undefined && body.instance !== null) {
    const parsed = typeof body.instance === "number" ? parseInstance(body.instance) : null;
    if (!parsed) return refused(`instance must be 1-${FLEET_MAX_INSTANCES}`, 400);
    instance = parsed;
  }

  const outcome = await runDashboardCommand(access, command, body.params, instance);
  if (outcome.status === 403) {
    return NextResponse.json({ error: "Forbidden", reason: outcome.reason, group: outcome.group }, { status: 403 });
  }
  if (!outcome.ok) return refused(outcome.message, outcome.status);
  if (outcome.queued) {
    return NextResponse.json({
      success: true,
      message: "Command queued",
      result: "Command queued",
      commandId: outcome.commandId
    });
  }
  return NextResponse.json({
    success: true,
    message: outcome.message,
    ...(outcome.data !== undefined && outcome.data !== null ? { data: outcome.data } : {}),
    // v1 player reads `result`
    result: outcome.message
  });
}

// GET recent commands for a guild (any member)
export async function GET(_request: Request, { params }: RouteContext) {
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;

  try {
    await connectToDatabase();

    const commands = await BotCommand
      .find({ guildId })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    return NextResponse.json(commands);
  } catch (error) {
    console.error("Error fetching commands:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
