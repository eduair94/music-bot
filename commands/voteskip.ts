import { ChatInputCommandInteraction, GuildMember, SlashCommandBuilder } from "discord.js";
import { useQueue } from "discord-player";
import { castSkipVote, skipVoteReply } from "../services/voteSkip";
import { i18n } from "../utils/i18n";

/**
 * /voteskip — vote to skip the song playing. Votes count among the people
 * listening in the bot's channel, at the server's configured share (default
 * 50%). /skip votes the same way for members who may not skip.
 */
export default {
  data: new SlashCommandBuilder()
    .setName("voteskip")
    .setDescription(i18n.__("voteskip.description")),

  async execute(interaction: ChatInputCommandInteraction) {
    const member = interaction.member as GuildMember;

    if (!member.voice.channel) {
      return interaction.reply({
        content: i18n.__("voteskip.notInVoice"),
        ephemeral: true
      });
    }

    const queue = useQueue(interaction.guildId!);
    if (!queue || !queue.currentTrack) {
      return interaction.reply({
        content: i18n.__("voteskip.noQueue"),
        ephemeral: true
      });
    }

    const vote = await castSkipVote(member, queue);
    return interaction.reply(skipVoteReply(vote, interaction.user.username) as any);
  }
};
