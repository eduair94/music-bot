import { type MessageComponentInteraction, MessageFlags } from "discord.js";
import type { TipFeature } from "../shared/clips";
import { TelemetryService } from "../services/telemetry";
import { commandEvent, noteRefusal, takeRefusal, takeRefusalQuery, takeWait, takeWaitReason } from "../services/telemetry/events";
import { noteFeatureUse } from "../services/tips/featureUse";
import { serverRuleMessage } from "./serverRules";

/**
 * A button or menu that does what a slash command does, treated like one: it
 * answers to the server's rules for that command (blacklist, allowed
 * channels, disabled commands) and is recorded as a use of it, with
 * `subcommand` telling where the press came from.
 */
export async function pressAsCommand(
  interaction: MessageComponentInteraction<"cached">,
  { command, subcommand, feature }: { command: string; subcommand: string; feature?: TipFeature },
  run: () => Promise<unknown>
): Promise<void> {
  const startedAt = Date.now();
  const record = (error?: unknown) => {
    const refused = takeRefusal(interaction);
    if (feature && error === undefined && !refused) void noteFeatureUse(interaction.guild, feature);
    TelemetryService.getInstance().record(
      commandEvent({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        command,
        subcommand,
        ok: error === undefined,
        error,
        durationMs: Date.now() - startedAt,
        refused,
        waitedMs: takeWait(interaction),
        waitedFor: takeWaitReason(interaction),
        query: takeRefusalQuery(interaction)
      })
    );
  };
  try {
    const refused = await serverRuleMessage(interaction, command);
    if (refused) {
      noteRefusal(interaction, "serverRule");
      await interaction.reply({ content: refused, flags: MessageFlags.Ephemeral });
    } else {
      await run();
    }
  } catch (error) {
    record(error ?? "unknown");
    throw error;
  }
  record();
}
