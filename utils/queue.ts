import { GuildMember, VoiceBasedChannel } from "discord.js";

export const canModifyQueue = (member: GuildMember) =>
  member.voice.channelId === member.guild.members.me!.voice.channelId;

/** People (not bots) in a voice channel. */
export function listenersIn(channel: VoiceBasedChannel | null | undefined): number {
  return channel?.members.filter((member) => !member.user.bot).size ?? 0;
}
