import { QueueRepeatMode } from "discord-player";
import { ChatInputCommandInteraction, GuildMember, MessageFlags, SlashCommandBuilder } from "discord.js";
import { DiscordPlayerService } from "../services/discordPlayer";
import { castSkipVote, clearSkipVotes, skipVoteReply } from "../services/voteSkip";
import { logAction } from "../utils/actionLog";
import { i18n } from "../utils/i18n";
import { canUse, denialMessage, djVerdict, isRequesterOf } from "../utils/permissions";
import { canModifyQueue } from "../utils/queue";

/**
 * /skip — skip the song playing, by the server's "skip" rule (checked here,
 * not by the router: the answer depends on the option). A member the rule
 * keeps out votes instead, as with /voteskip, when the server allows votes.
 * `force`: DJs and server admins skip at once, with no vote, and move on from
 * a song on loop (its loop is turned off).
 */
export default {
  data: new SlashCommandBuilder()
    .setName("skip")
    .setDescription(i18n.__("skip.description"))
    .addBooleanOption((opt) => opt.setName("force").setDescription(i18n.__("skip.optionForce"))),
  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const ephemeral = MessageFlags.Ephemeral;
    const member = interaction.member as GuildMember;

    if (!canModifyQueue(member)) {
      return interaction.reply({ content: i18n.__("common.errorNotChannel"), flags: ephemeral }).catch(console.error);
    }

    const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
    // The queue existing means there's an active player session; a song in transition can still be skipped.
    if (!queue || queue.deleted) {
      console.log(`[skip] No queue found for guild ${interaction.guildId}`);
      return interaction.reply({ content: i18n.__("skip.errorNotQueue"), flags: ephemeral }).catch(console.error);
    }

    const currentTrack = queue.currentTrack;
    const force = interaction.options.getBoolean("force") ?? false;

    if (force) {
      const dj = await djVerdict(interaction, "skip");
      if (!dj.ok) return interaction.reply({ content: `🔒 ${i18n.__("skip.forceNeedsDj")}`, flags: ephemeral });
    } else {
      const verdict = await canUse(interaction, "skip", { isRequester: isRequesterOf(currentTrack, interaction.user.id) });
      if (!verdict.ok) {
        // Not allowed to skip: this counts as a vote, unless votes are off or the member is denied by name or role.
        const vote = currentTrack ? await castSkipVote(member, queue) : null;
        if (!vote || vote.kind === "off" || vote.kind === "denied") {
          return interaction.reply({ content: denialMessage(verdict), flags: ephemeral, allowedMentions: { parse: [] } });
        }
        return interaction.reply(skipVoteReply(vote, interaction.user.username) as any);
      }
    }

    await interaction.deferReply().catch(console.error);

    const unlooped = force && queue.repeatMode === QueueRepeatMode.TRACK;
    if (unlooped) queue.setRepeatMode(QueueRepeatMode.OFF);
    clearSkipVotes(interaction.guildId);

    console.log(`[skip] Skipping: ${currentTrack?.title || "current track"}${force ? " (forced)" : ""}`);
    const skipResult = queue.node.skip();
    console.log(`[skip] Skip result: ${skipResult}`);

    await logAction(interaction.guild, interaction.user, "skip", () => currentTrack?.title || i18n.__("actionLog.detail.currentTrack"));

    const result = i18n.__mf(force ? "skip.forced" : "skip.result", { author: interaction.user.id });
    const content = unlooped ? `${result}\n-# 🔁 ${i18n.__("skip.loopOff")}` : result;
    return interaction.editReply({ content, allowedMentions: { parse: [] } }).catch(console.error);
  }
};
