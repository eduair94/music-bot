import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  type GuildMember,
  type GuildTextBasedChannel,
  type Message,
  MessageFlags,
  MessageType
} from "discord.js";
import { CrewMember } from "../../models/CrewMember";
import { JOIN_PASS_HOURS, JOIN_XP } from "../../shared/crew";
import { botInviteUrl } from "../../shared/links";
import type { ComponentInteraction } from "../../structs/componentRouter";
import { DatabaseService } from "../database";
import { buildListenerCard, fetchAvatar } from "../levels/view";
import { renderArrivalCard } from "./cards";
import type { HqContext } from "./context";
import { enroll, isCrew, isGone } from "./crew";

/**
 * #arrivals is the server's system channel: Discord writes "X joined" there.
 * Each of those lines is answered with a drawn card and then removed, so a
 * line that is still there is one to do (also after a restart).
 */

/** Cards drawn per round (every 20 s): a raid must not hold the process that sends the music. */
const PER_ROUND = 5;
/** Messages read at a time, and how many times at most in one round. */
const PAGE = 50;
const MAX_PAGES = 10;

const isJoinLine = (m: Message): boolean => m.type === MessageType.UserJoin && !m.author.bot;

const channelUrl = (channel: GuildTextBasedChannel) => `https://discord.com/channels/${channel.guildId}/${channel.id}`;

export function buildArrival(hq: HqContext, member: GuildMember, number: number, gifts: boolean, png: Buffer) {
  const general = hq.channel("general");
  const ask = hq.channel("ask-bypass");
  const lines = [
    `### 🎟️ Welcome, <@${member.id}>! You're crew member #${number}.`,
    "Your crew perks work in **every server** where you use Bypass:",
    "• a crew edition of your `/user profile` card",
    "• +20% listening XP",
    ...(gifts ? [`• **${JOIN_XP} XP** and **${JOIN_PASS_HOURS} hours of 24/7 mode and studio quality**, on from now`] : []),
    general ? `-# Say hi in <#${general.id}>: what are you listening to today?` : ""
  ];
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("hq:card").setEmoji("🎟️").setLabel("See my crew card").setStyle(ButtonStyle.Primary),
    ...(ask ? [new ButtonBuilder().setURL(channelUrl(ask)).setEmoji("🤖").setLabel("Ask Bypass AI").setStyle(ButtonStyle.Link)] : []),
    new ButtonBuilder().setURL(botInviteUrl()).setEmoji("➕").setLabel("Add Bypass").setStyle(ButtonStyle.Link)
  );
  return {
    content: lines.filter(Boolean).join("\n"),
    files: [new AttachmentBuilder(png, { name: "welcome.png", description: `Welcome ticket for ${member.displayName}, crew member ${number}` })],
    components: [row],
    allowedMentions: { users: [member.id] }
  };
}

async function answer(hq: HqContext, line: Message, channel: GuildTextBasedChannel): Promise<void> {
  const guild = hq.guild()!;
  const member = await guild.members.fetch({ user: line.author.id, cache: false, force: true }).catch((error) => {
    // Gone again before the card: nobody to welcome.
    if (isGone(error)) return null;
    throw error;
  });
  if (!member) return void (await line.delete());

  const { number, gifts } = await enroll(member);
  // Claimed per line: a post that went out while its line could not be removed is not repeated.
  const claim = await CrewMember.updateOne({ userId: member.id, arrivalId: { $ne: line.id } }, { $set: { arrivalId: line.id } });
  if (claim.modifiedCount === 1) {
    try {
      const avatar = await fetchAvatar(member.user).catch(() => null);
      const png = await renderArrivalCard({ name: member.displayName, avatar, number, since: member.joinedAt ?? new Date() });
      await channel.send(buildArrival(hq, member, number, gifts, png));
      console.log(`[HQ] Welcomed ${member.id} as crew #${number}`);
    } catch (error) {
      await CrewMember.updateOne({ userId: member.id }, { $set: { arrivalId: null } }).catch(() => undefined);
      throw error;
    }
  }
  await line.delete();
}

/** Whether lines may be waiting under the newest page: at start, and while a rush is worked off (its cards pile up on top). */
let backlog = true;

/** The join lines waiting, newest first. Reads one page, and further back in a rush. */
async function joinLines(channel: GuildTextBasedChannel): Promise<Message[]> {
  const lines: Message[] = [];
  let before: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const messages = [...(await channel.messages.fetch({ limit: PAGE, before, cache: false })).values()];
    lines.push(...messages.filter(isJoinLine));
    const oldest = messages.at(-1);
    if (messages.length < PAGE || !oldest || !(backlog || isJoinLine(oldest))) break;
    before = oldest.id;
  }
  return lines;
}

export async function welcomeArrivals(hq: HqContext): Promise<void> {
  const channel = hq.channel("arrivals");
  // Only the system channel: anywhere else a join line is somebody's history.
  if (!channel || hq.guild()?.systemChannelId !== channel.id || !DatabaseService.getInstance().isReady()) return;
  const lines = (await joinLines(channel)).reverse();
  backlog = lines.length > PER_ROUND;
  for (const line of lines.slice(0, PER_ROUND)) {
    await answer(hq, line, channel).catch((error) => console.warn(`[HQ] Welcome of ${line.author.id} failed:`, error?.message ?? error));
  }
}

/** "See my crew card": the presser's own card, privately. */
export async function showOwnCard(interaction: ComponentInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await isCrew(interaction.user);
  const member = interaction.member as { displayName?: string } | null;
  const card = await buildListenerCard(interaction.user, member?.displayName ?? interaction.user.globalName ?? interaction.user.username);
  await interaction.editReply({
    content: "This is your card in every server with Bypass: `/user profile` shows it. Listening in a voice channel fills in the lineup.",
    files: [new AttachmentBuilder(card.png, { name: "listening-card.png" })]
  });
}
