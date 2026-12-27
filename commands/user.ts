import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type User
} from "discord.js";
import { isCrew } from "../services/hq/crew";
import { PatreonService } from "../services/patreon";
import { makePoster, posterBlock, posterEnabled, type PosterRefusal } from "../services/levels/poster";
import { genresFor } from "../services/levels/genres";
import { globalRank, guildLeaderboard, guildRank, readProfile } from "../services/levels/store";
import { buildListenerCard, formatHours, formatNumber } from "../services/levels/view";
import { genreMinutes, levelForXp, POSTER_LEVEL, tierForLevel } from "../services/levels/logic";
import { DatabaseService } from "../services/database";
import { SUPPORT_INVITE_URL } from "../shared/links";
import { mention } from "../structs/commandRegistry";
import { i18n } from "../utils/i18n";

/**
 * Listener levels (services/levels): the listening card, the personal poster
 * and the server's top listeners. The old profile fields (account age,
 * premium) now ride along as one line under the card.
 */

const CARD_FILE = "listening-card.png";

function displayNameOf(interaction: ChatInputCommandInteraction, user: User): string {
  const member = interaction.guild?.members.cache.get(user.id);
  return member?.displayName ?? user.globalName ?? user.username;
}

async function premiumLine(userId: string): Promise<string | null> {
  const premium = await PatreonService.getInstance().getPremiumFeatures(userId).catch(() => null);
  if (!premium?.tier || premium.tier === "free") return null;
  return `⭐ ${premium.tier.charAt(0).toUpperCase()}${premium.tier.slice(1)}`;
}

async function showProfile(interaction: ChatInputCommandInteraction) {
  const target = interaction.options.getUser("target") ?? interaction.user;
  if (target.bot) {
    return interaction.reply({ content: `❌ ${i18n.__("levels.profile.bot")}`, flags: MessageFlags.Ephemeral });
  }
  await interaction.deferReply();
  const self = target.id === interaction.user.id;
  // Asked first: someone it notices now gets the crew edition on this very card.
  const crew = self && (await isCrew(target));
  const card = await buildListenerCard(target, displayNameOf(interaction, target));

  const facts: string[] = [];
  const xp = card.profile?.xp ?? 0;
  if (xp > 0) {
    const [server, overall] = await Promise.all([
      interaction.guildId ? guildRank(interaction.guildId, target.id).catch(() => null) : null,
      globalRank(xp).catch(() => null)
    ]);
    const ranks = [
      server ? i18n.__mf("levels.profile.serverRank", { rank: server.rank }) : null,
      overall ? i18n.__mf("levels.profile.globalRank", { rank: formatNumber(overall) }) : null
    ].filter(Boolean);
    if (ranks.length) facts.push(`🏆 ${ranks.join(" · ")}`);
  }
  if (self) {
    if (card.streak > 0 && !card.listenedToday) {
      facts.push(`🔥 ${i18n.__mf("levels.profile.keepStreak", { days: card.streak })}`);
    }
    // No poster promises while the feature is off (no image key).
    if (posterEnabled()) {
      if (card.progress.level < POSTER_LEVEL) {
        facts.push(`🎨 ${i18n.__mf("levels.profile.posterAt", { level: POSTER_LEVEL })}`);
      } else if (!posterBlock({ xp, posterAt: card.profile?.posterAt ?? null, posterLevel: card.profile?.posterLevel ?? 0 })) {
        facts.push(`🎨 ${i18n.__mf("levels.profile.posterReady", { command: mention("user", "poster") })}`);
      }
    }
    if (xp === 0) facts.push(i18n.__("levels.profile.howToEarn"));
  }
  if (self && !crew) facts.push(`🎟️ ${i18n.__("levels.profile.joinCrew")}`);
  const premium = await premiumLine(target.id);
  if (premium) facts.push(premium);

  return interaction.editReply({
    content: facts.join("\n") || undefined,
    files: [new AttachmentBuilder(card.png, { name: CARD_FILE })],
    components: self && !crew ? [joinRow()] : [],
    allowedMentions: { parse: [] }
  });
}

/** The way into the official server, for people who are not crew yet. */
function joinRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setURL(SUPPORT_INVITE_URL).setEmoji("💜").setLabel(i18n.__("welcome.join")).setStyle(ButtonStyle.Link)
  );
}

function refusalText(reason: PosterRefusal, readyAt?: Date): string {
  switch (reason) {
    case "level":
      return i18n.__mf("levels.poster.level", { level: POSTER_LEVEL });
    case "cooldown":
      return i18n.__mf("levels.poster.cooldown", { when: readyAt ? `<t:${Math.floor(readyAt.getTime() / 1000)}:R>` : "" });
    case "cap":
      return i18n.__("levels.poster.cap");
    case "busy":
      return i18n.__("levels.poster.busy");
    case "disabled":
      return i18n.__("levels.poster.disabled");
    default:
      return i18n.__("levels.poster.failed");
  }
}

async function makeOwnPoster(interaction: ChatInputCommandInteraction) {
  const user = interaction.user;
  // One quick read decides; a refusal is instant and private.
  const profile = await readProfile(user.id);
  const block = posterBlock({ xp: profile?.xp ?? 0, posterAt: profile?.posterAt ?? null, posterLevel: profile?.posterLevel ?? 0 });
  if (block) {
    return interaction.reply({ content: `🎨 ${refusalText(block.reason, block.readyAt)}`, flags: MessageFlags.Ephemeral });
  }
  await interaction.reply({ content: `🎨 ${i18n.__("levels.poster.working")}` });
  const genreMap = await genresFor(profile?.artists ?? []).catch(() => new Map());
  const genres = genreMinutes(profile?.artists ?? [], (key) => genreMap.get(key)).map((g) => g.genre);
  // The public "working" reply must always end in a result, never stay up.
  try {
    const made = await makePoster(user.id, genres);
    if (!made.ok) return await interaction.editReply({ content: `🎨 ${refusalText(made.reason)}` });
    const card = await buildListenerCard(user, displayNameOf(interaction, user));
    return await interaction.editReply({
      content: `🎨 ${i18n.__mf("levels.poster.done", { tier: i18n.__(`levels.tier.${card.tier.id}`) })}`,
      files: [new AttachmentBuilder(card.png, { name: CARD_FILE })],
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    console.warn(`[Levels] /user poster failed for ${user.id}:`, (error as Error)?.message ?? error);
    return interaction.editReply({ content: `🎨 ${refusalText("failed")}` }).catch(() => undefined);
  }
}

async function showLeaderboard(interaction: ChatInputCommandInteraction) {
  if (!interaction.guildId || !interaction.guild) {
    return interaction.reply({ content: `❌ ${i18n.__("common.guild_only")}`, flags: MessageFlags.Ephemeral });
  }
  await interaction.deferReply();
  const rows = await guildLeaderboard(interaction.guildId, 10);
  if (rows.length === 0) {
    return interaction.editReply({ content: `🎧 ${i18n.__("levels.leaderboard.empty")}` });
  }
  const medals = ["🥇", "🥈", "🥉"];
  const lines = rows.map((row, i) => {
    const level = levelForXp(row.xp);
    const tier = i18n.__(`levels.tier.${tierForLevel(level).id}`);
    return `${medals[i] ?? `**${i + 1}.**`} <@${row.userId}> · ${i18n.__mf("levels.leaderboard.row", {
      level,
      tier,
      hours: formatHours(row.minutes)
    })}`;
  });
  const embed = new EmbedBuilder()
    .setColor(0x151515)
    .setTitle(i18n.__mf("levels.leaderboard.title", { server: interaction.guild.name }))
    .setDescription(lines.join("\n"))
    .setFooter({ text: i18n.__("levels.leaderboard.footer") });
  return interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

export default {
  data: new SlashCommandBuilder()
    .setName("user")
    .setDescription(i18n.__("user.description"))
    .addSubcommand((sub) =>
      sub
        .setName("profile")
        .setDescription(i18n.__("user.profile.description"))
        .addUserOption((opt) => opt.setName("target").setDescription(i18n.__("user.profile.optionTarget")))
    )
    .addSubcommand((sub) => sub.setName("poster").setDescription(i18n.__("user.poster.description")))
    .addSubcommand((sub) => sub.setName("leaderboard").setDescription(i18n.__("user.leaderboard.description"))),
  cooldown: 5,

  async execute(interaction: ChatInputCommandInteraction) {
    if (!DatabaseService.getInstance().isReady()) {
      return interaction.reply({ content: `❌ ${i18n.__("levels.unavailable")}`, flags: MessageFlags.Ephemeral });
    }
    switch (interaction.options.getSubcommand()) {
      case "profile":
        return showProfile(interaction);
      case "poster":
        return makeOwnPoster(interaction);
      case "leaderboard":
        return showLeaderboard(interaction);
      default:
        return interaction.reply({ content: `❌ ${i18n.__("common.unknownSubcommand")}`, flags: MessageFlags.Ephemeral });
    }
  }
};
