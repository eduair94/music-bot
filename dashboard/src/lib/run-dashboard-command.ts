import "server-only";
import { commandGroup, type Group } from "../../../shared/permissions";
import { planDashboardCommand, searchData, type CommandPlan } from "./dashboard-commands";
import { readPlaybackSnapshot, type GuildAccess } from "./guild-access";
import { BotCommand, type IBotCommand } from "./models/BotCommand";
import { connectToDatabase } from "./mongodb";

/**
 * Dashboard player commands, shared by POST /api/guilds/[guildId]/commands
 * and the site assistant: same checks, same queue, same wait for the bot.
 */

export interface CommandOutcome {
  ok: boolean;
  /** 200, 400, 403, 500 or 504. */
  status: number;
  message: string;
  /** search: { results: LiveTrack[] } */
  data?: unknown;
  /** The bot did not answer in time; the command is left pending. */
  queued?: boolean;
  commandId?: string;
  /** 403 */
  reason?: string;
  /** 403 */
  group?: Group;
}

/** The command's checks only (nothing is queued): params, volume clamp and the server's permission rule. */
export async function previewDashboardCommand(access: GuildAccess, command: string, rawParams: unknown, instance?: number): Promise<CommandPlan> {
  // The playback state only matters for the group check (requester / alone with the bot).
  const playback = commandGroup(command) ? await readPlaybackSnapshot(access.guildId, instance ?? 1) : null;
  return planDashboardCommand(access, command, rawParams, playback);
}

/** Check, queue for the bot and wait for its answer ("play" and "search" run the full pipeline, so they wait longer). */
export async function runDashboardCommand(access: GuildAccess, command: string, rawParams: unknown, instance?: number): Promise<CommandOutcome> {
  const plan = await previewDashboardCommand(access, command, rawParams, instance);
  if (!plan.ok) {
    return plan.status === 403
      ? { ok: false, status: 403, message: plan.message, reason: plan.reason, group: plan.group }
      : { ok: false, status: plan.status, message: plan.message };
  }

  try {
    await connectToDatabase();

    const botCommand = await BotCommand.create({
      guildId: access.guildId,
      command,
      params: plan.params,
      status: "pending",
      requestedBy: { id: access.userId, username: access.username },
      userId: access.userId,
      ...(instance !== undefined ? { instance } : {})
    });

    const startTime = Date.now();
    const timeout = command === "play" || command === "search" ? 20000 : 5000;

    while (Date.now() - startTime < timeout) {
      const updated = (await BotCommand.findById(botCommand._id).lean()) as (IBotCommand & { data?: unknown }) | null;

      if (updated && updated.status !== "pending" && updated.status !== "processing") {
        if (updated.status === "completed") {
          const message = updated.result || "Done";
          const data = command === "search" ? searchData(updated.data) : updated.data;
          return { ok: true, status: 200, message, ...(data !== undefined && data !== null ? { data } : {}) };
        }
        return { ok: false, status: 400, message: updated.error || "Command failed" };
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    // Timeout: the command is still pending. A search without results is of no use.
    if (command === "search") return { ok: false, status: 504, message: "The bot did not answer in time, try again" };
    return { ok: true, status: 200, message: "Command queued", queued: true, commandId: String(botCommand._id) };
  } catch (error) {
    if ((error as { name?: string })?.name === "ValidationError") {
      return { ok: false, status: 400, message: "The bot does not accept this command yet" };
    }
    console.error("Error creating command:", error);
    return { ok: false, status: 500, message: "Internal server error" };
  }
}
