import type { GuildQueue, Track } from "discord-player";
import { EmbedBuilder, type GuildMember, type InteractionReplyOptions, MessageFlags } from "discord.js";
import { i18n } from "../utils/i18n";
import { permissionConfigFor, voteDenial } from "../utils/permissions";

/**
 * Vote-skip, shared by /voteskip and /skip (a member who may not skip votes
 * instead): one ballot per server for the song playing, the share of
 * listeners the server set (`options.voteSkip`, 50% by default).
 */

/** Votes needed among `listeners` people at `percentage` % (1-100), at least one. */
export function votesNeeded(listeners: number, percentage: number): number {
  const share = Math.min(100, Math.max(1, percentage)) / 100;
  return Math.max(1, Math.ceil(listeners * share));
}

/** Votes of people still listening: someone who voted and left no longer counts. */
export function countedVotes(voters: ReadonlySet<string>, listeners: ReadonlySet<string>): number {
  let count = 0;
  for (const id of voters) if (listeners.has(id)) count++;
  return count;
}

export type SkipVote =
  /** The server turned vote-skip off. */
  | { kind: "off" }
  /** The member is denied "skip" by name or role: no vote either. */
  | { kind: "denied"; message: string }
  /** Not in the bot's voice channel, or nothing is playing. */
  | { kind: "notListening" }
  | { kind: "already"; current: number; required: number }
  | { kind: "voted"; current: number; required: number }
  /** Enough votes: the song was skipped. */
  | { kind: "passed"; track: Track };

interface Ballot {
  trackId: string;
  voters: Set<string>;
}

const ballots = new Map<string, Ballot>();

/** Forget the server's open vote (the song was skipped another way, or the session ended). */
export function clearSkipVotes(guildId: string): void {
  ballots.delete(guildId);
}

/** Count `member`'s vote to skip the song playing in `queue`; skips it once enough agree. */
export async function castSkipVote(member: GuildMember, queue: GuildQueue): Promise<SkipVote> {
  const track = queue.currentTrack;
  const channel = queue.channel;
  if (!track || !channel || member.voice.channelId !== channel.id) return { kind: "notListening" };

  const { voteSkip } = (await permissionConfigFor(member.guild.id)).options;
  if (!voteSkip.enabled) return { kind: "off" };
  const denied = await voteDenial(member, "skip");
  if (denied) return { kind: "denied", message: denied };

  const guildId = member.guild.id;
  let ballot = ballots.get(guildId);
  if (!ballot || ballot.trackId !== track.id) {
    ballot = { trackId: track.id, voters: new Set() };
    ballots.set(guildId, ballot);
  }

  const listeners = new Set(channel.members.filter((m) => !m.user.bot).map((m) => m.id));
  const required = votesNeeded(listeners.size, voteSkip.percentage);
  if (ballot.voters.has(member.id)) return { kind: "already", current: countedVotes(ballot.voters, listeners), required };

  ballot.voters.add(member.id);
  const current = countedVotes(ballot.voters, listeners);
  if (current < required) return { kind: "voted", current, required };

  ballots.delete(guildId);
  queue.node.skip();
  return { kind: "passed", track };
}

/**
 * /skip and the panel's ⏭ for a member the server's skip rule keeps out: they
 * vote instead. The reply to send, or null when they get no vote either
 * (votes off, denied by name or role, nothing playing) and the refusal stands.
 */
export async function voteInsteadOfSkip(member: GuildMember, queue: GuildQueue): Promise<InteractionReplyOptions | null> {
  if (!queue.currentTrack) return null;
  const vote = await castSkipVote(member, queue);
  if (vote.kind === "off" || vote.kind === "denied") return null;
  return skipVoteReply(vote, member.user.username);
}

const VOTE_COLOR = "#F8AA2A";

/** The answer to a vote: the running count and a pass are public, refusals private. */
export function skipVoteReply(vote: SkipVote, username: string): InteractionReplyOptions {
  const ephemeral = (content: string): InteractionReplyOptions => ({ content, flags: MessageFlags.Ephemeral });
  switch (vote.kind) {
    case "off":
      return ephemeral(`🔒 ${i18n.__("permissions.voteSkipOff")}`);
    case "denied":
      return ephemeral(vote.message);
    case "notListening":
      return ephemeral(i18n.__("player.notInVoice"));
    case "already":
      return ephemeral(i18n.__("voteskip.alreadyVoted"));
    case "passed":
      return {
        embeds: [
          new EmbedBuilder()
            .setTitle(i18n.__("voteskip.skippedTitle"))
            .setDescription(i18n.__mf("voteskip.skipped", { title: vote.track.title }))
            .setColor(VOTE_COLOR)
        ]
      };
    case "voted":
      return {
        embeds: [
          new EmbedBuilder()
            .setTitle(i18n.__("voteskip.title"))
            .setDescription(i18n.__mf("voteskip.voted", { user: username, current: vote.current, required: vote.required }))
            .setColor(VOTE_COLOR)
        ]
      };
  }
}
