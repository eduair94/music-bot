import {
  AutocompleteInteraction,
  ChannelType,
  ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder
} from "discord.js";
import type { Command } from "../interfaces/Command";
import { releases, runFeedTest } from "../services/releases";
import { artistAutocomplete, buildFeedView } from "../services/releases/views";
import type { Owner } from "../services/releases/follows";
import { isSpotifyId, LIMITS } from "../shared/releases";
import { safeText, truncate } from "../utils/format";
import { descriptionLocalizations, i18n } from "../utils/i18n";

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_PINGS = { parse: [] as [] };

function described<T extends { setDescription(text: string): T; setDescriptionLocalizations(map: Record<string, string> | null): T }>(builder: T, key: string): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}

/** Readable result of a test post. */
function testLine(result: string, channelId: string | null): string {
  const channel = channelId ? `<#${channelId}>` : "#?";
  if (result === "sent") return i18n.__mf("releasefeed.testSent", { channel });
  const known = ["missing_access", "missing_send", "missing_embed", "channel_gone", "bot_not_in_guild", "no_channel", "not_running"];
  const reason = i18n.__(`releasefeed.error.${known.includes(result) ? result : "failed"}`);
  return `⚠️ ${i18n.__mf("releasefeed.testFailed", { channel, reason })}`;
}

const command: Command = {
  category: "settings",
  data: described(new SlashCommandBuilder().setName("releasefeed"), "releasefeed.description")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      described(sub.setName("channel"), "releasefeed.sub.channel")
        .addChannelOption((opt) =>
          described(opt.setName("channel"), "releasefeed.opt.channel").setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
        .addRoleOption((opt) => described(opt.setName("role"), "releasefeed.opt.role").setRequired(false))
    )
    .addSubcommand((sub) =>
      described(sub.setName("follow"), "releasefeed.sub.follow").addStringOption((opt) =>
        described(opt.setName("artist"), "releasefeed.opt.artist").setRequired(true).setAutocomplete(true).setMaxLength(200)
      )
    )
    .addSubcommand((sub) =>
      described(sub.setName("unfollow"), "releasefeed.sub.unfollow").addStringOption((opt) =>
        described(opt.setName("artist"), "releasefeed.opt.followed").setRequired(true).setAutocomplete(true)
      )
    )
    .addSubcommand((sub) => described(sub.setName("list"), "releasefeed.sub.list"))
    .addSubcommand((sub) => described(sub.setName("test"), "releasefeed.sub.test"))
    .addSubcommand((sub) => described(sub.setName("off"), "releasefeed.sub.off")),

  async autocomplete(interaction: AutocompleteInteraction) {
    if (!interaction.inCachedGuild()) return interaction.respond([]);
    const focused = interaction.options.getFocused(true);
    if (interaction.options.getSubcommand(false) === "unfollow") {
      const q = String(focused.value).toLowerCase();
      const list = await releases().store.listFollows("guild", interaction.guildId);
      return interaction.respond(
        list.filter((f) => f.artistName.toLowerCase().includes(q)).slice(0, 25).map((f) => ({ name: truncate(f.artistName, 100), value: f.artistId }))
      );
    }
    return interaction.respond(await artistAutocomplete(String(focused.value), releases().source));
  },

  // Gated by the server's "settings" rule in the router (shared/permissions COMMAND_GROUPS).
  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    const owner: Owner = { type: "guild", id: guildId };
    const { store, follows } = releases();
    await interaction.deferReply({ flags: EPHEMERAL });

    try {
      switch (sub) {
        case "channel": {
          const channel = interaction.options.getChannel("channel", true);
          const role = interaction.options.getRole("role");
          if (role && role.id === guildId) return await interaction.editReply({ content: i18n.__("releasefeed.noEveryone") });
          await store.upsertFeed(guildId, { channelId: channel.id, roleId: role?.id ?? null, enabled: true, configuredBy: interaction.user.id });
          const lines = [i18n.__mf("releasefeed.channelSet", { channel: `<#${channel.id}>` })];
          if (role) {
            lines.push(i18n.__mf("releasefeed.roleSet", { role: `<@&${role.id}>` }));
            const me = interaction.guild.members.me;
            if (!role.mentionable && !me?.permissions.has(PermissionFlagsBits.MentionEveryone)) {
              lines.push(i18n.__mf("releasefeed.roleNotMentionable", { role: `<@&${role.id}>` }));
            }
          }
          lines.push(testLine(await runFeedTest(guildId, interaction.user.id), channel.id));
          return await interaction.editReply({ content: lines.join("\n"), allowedMentions: NO_PINGS });
        }

        case "follow": {
          const outcome = await follows.follow(owner, interaction.options.getString("artist", true), interaction.user.id);
          if (!outcome.ok) {
            const content =
              outcome.reason === "limit"
                ? i18n.__mf("releasefeed.limit", { limit: LIMITS.serverArtists })
                : outcome.reason === "unavailable"
                  ? i18n.__("releases.unavailable")
                  : i18n.__("releases.notFound");
            return await interaction.editReply({ content: `⚠️ ${content}` });
          }
          const artist = safeText(outcome.artist.name, 80);
          const lines = [i18n.__mf(outcome.status === "added" ? "releasefeed.followed" : "releasefeed.alreadyFollowing", { artist })];
          if (!(await store.getFeed(guildId))?.channelId) lines.push(i18n.__("releasefeed.noChannel"));
          return await interaction.editReply({ content: lines.join("\n"), allowedMentions: NO_PINGS });
        }

        case "unfollow": {
          const ref = interaction.options.getString("artist", true);
          const list = await store.listFollows("guild", guildId);
          const found = list.find((f) => f.artistId === ref) ?? list.find((f) => f.artistName.toLowerCase() === ref.toLowerCase());
          if (!found || !isSpotifyId(found.artistId) || !(await follows.unfollow(owner, found.artistId))) {
            return await interaction.editReply({ content: i18n.__("releasefeed.notFollowing") });
          }
          return await interaction.editReply({ content: i18n.__mf("releasefeed.unfollowed", { artist: safeText(found.artistName, 80) }), allowedMentions: NO_PINGS });
        }

        case "list": {
          const view = buildFeedView(guildId, await store.getFeed(guildId), await follows.list(owner));
          return await interaction.editReply({ components: [view], flags: V2, allowedMentions: NO_PINGS } as any);
        }

        case "test": {
          const feed = await store.getFeed(guildId);
          return await interaction.editReply({ content: testLine(await runFeedTest(guildId, interaction.user.id), feed?.channelId ?? null), allowedMentions: NO_PINGS });
        }

        case "off": {
          await store.upsertFeed(guildId, { enabled: false });
          return await interaction.editReply({ content: i18n.__("releasefeed.off") });
        }
      }
    } catch (error) {
      console.error(`[releasefeed] /releasefeed ${sub} failed:`, error);
      return interaction.editReply({ content: `⚠️ ${i18n.__("releases.error")}` }).catch(() => undefined);
    }
  }
};

export default command;
