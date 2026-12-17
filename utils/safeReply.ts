import { ButtonInteraction, CommandInteraction, InteractionReplyOptions, MessageFlags, MessagePayload, RepliableInteraction } from "discord.js";

export async function safeReply(
  interaction: CommandInteraction | ButtonInteraction, 
  content: string | InteractionReplyOptions | MessagePayload
) {
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(content);
    } else {
      await interaction.reply(content);
    }
  } catch (error) {
    console.error(error);
  }
}

/**
 * A private (ephemeral) text answer that mentions nobody: a refusal, a
 * confirmation. Follows up when the interaction was already answered or
 * deferred; a lost interaction is only logged.
 */
export async function replyPrivately(interaction: RepliableInteraction, content: string): Promise<void> {
  const payload = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } } as const;
  try {
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
    else await interaction.reply(payload);
  } catch (error) {
    console.warn("[reply] Could not answer:", (error as Error)?.message ?? error);
  }
}
