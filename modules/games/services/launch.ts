import { ApplicationFlags, type ChatInputCommandInteraction, MessageFlags, PermissionFlagsBits } from "discord.js";
import { BOT_APPLICATION_ID, SUPPORT_INVITE_URL } from "../../../shared/links";
import { GAME_EMOJI, type GameId, LAUNCH_PICK_TTL_SECONDS, launchPickKey } from "../../../shared/activityGames";
import { getRedis } from "../../../shared/services/redis";
import { withTimeout } from "../../../services/growth/logic";
import { noteRefusal } from "../../../services/telemetry/events";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { launchFailure } from "./launchLogic";

const PICK_TIMEOUT_MS = 600;

/** The App Directory page of the primary application (it lists and launches its Activity). */
export const APP_DIRECTORY_URL = `https://discord.com/discovery/applications/${BOT_APPLICATION_ID}`;

/**
 * Remember the game a member asked for, so the Activity opens on it
 * (LAUNCH_ACTIVITY carries no payload). Best effort: without Redis the
 * Activity opens on its lobby, which is fine.
 */
async function rememberPick(channelId: string, userId: string, game: GameId): Promise<void> {
  try {
    await withTimeout(
      getRedis().set(launchPickKey(channelId, userId), game, "EX", LAUNCH_PICK_TTL_SECONDS),
      PICK_TIMEOUT_MS,
      null
    );
  } catch (error) {
    console.warn("[Games] Could not store the /game pick:", (error as Error)?.message ?? error);
  }
}

function embeddedFlag(interaction: ChatInputCommandInteraction): boolean | null {
  const flags = interaction.client.application?.flags;
  return flags ? flags.has(ApplicationFlags.Embedded) : null;
}

/**
 * /game: open the games Activity for the member (LAUNCH_ACTIVITY), on the
 * picked game when there is one; explain privately when Discord can't.
 */
export async function openGames(
  interaction: ChatInputCommandInteraction<"cached">,
  game: GameId | null
): Promise<void> {
  // Activities follow the member's own "Use Activities" permission in the channel.
  if (!interaction.memberPermissions.has(PermissionFlagsBits.UseEmbeddedActivities)) {
    noteRefusal(interaction, "activity_permission");
    await interaction.reply({ content: `🚫 ${i18n.__("games.launch.noPermission")}`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (game) await rememberPick(interaction.channelId, interaction.user.id, game);

  try {
    await interaction.launchActivity();
    return;
  } catch (error) {
    const failure = launchFailure(error, embeddedFlag(interaction));
    console.warn(`[Games] launchActivity refused (${failure}):`, (error as Error)?.message ?? error);
    if (failure === "expired") return;
    noteRefusal(interaction, failure === "notEnabled" ? "activity_not_enabled" : "activity_cannot_host");
    const lines = [
      `${GAME_EMOJI[game ?? "quiz"]} ${i18n.__(`games.launch.${failure}`)}`,
      i18n.__mf("games.launch.meanwhile", { guess: mention("guess", "start") }),
      `-# ${i18n.__mf("games.launch.links", { directory: APP_DIRECTORY_URL, support: SUPPORT_INVITE_URL })}`
    ];
    await interaction
      .reply({ content: lines.join("\n"), flags: MessageFlags.Ephemeral })
      .catch((replyError: unknown) =>
        console.warn("[Games] Fallback reply failed:", (replyError as Error)?.message ?? replyError)
      );
  }
}
