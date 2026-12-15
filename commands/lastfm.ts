import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import { DatabaseService } from "../services/database";
import { getLastfmLink, setScrobbling, unlinkLastfm, type LastfmLink } from "../services/lastfm/store";
import { LASTFM_APPS_URL, LASTFM_START_PATH } from "../shared/lastfm";
import { lastfmAvailable } from "../shared/lastfmServer";
import { SITE_URL } from "../shared/links";
import { mention } from "../structs/commandRegistry";
import { linkLabel, safeText } from "../utils/format";
import { descriptionLocalizations, i18n } from "../utils/i18n";

/**
 * /lastfm — scrobble the songs you hear with Bypass to your Last.fm. Linking
 * happens on the site (Last.fm web auth, dashboard /api/lastfm); the player
 * side is services/lastfm. Everything here answers privately. Hidden until
 * LASTFM_API_KEY, LASTFM_API_SECRET and LINKED_ACCOUNTS_KEY are set.
 */

const EPHEMERAL = MessageFlags.Ephemeral;
const NO_PINGS = { parse: [] as [] };
const LINK_URL = `${SITE_URL}${LASTFM_START_PATH}`;

function described<T extends { setDescription(text: string): T; setDescriptionLocalizations(map: Record<string, string> | null): T }>(
  builder: T,
  key: string
): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}

function linkRow(label: string, url = LINK_URL) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(label));
}

const profileUrl = (name: string) => `https://www.last.fm/user/${encodeURIComponent(name)}`;
const named = (link: LastfmLink) => ({ name: linkLabel(link.name, 60), url: profileUrl(link.name) });

function notLinked() {
  return {
    content: `🔗 ${i18n.__mf("lastfm.notLinked", { command: mention("lastfm", "link") })}`,
    components: [linkRow(i18n.__("lastfm.linkButton"))]
  };
}

async function answer(sub: string, interaction: ChatInputCommandInteraction) {
  const userId = interaction.user.id;

  if (sub === "link") {
    const link = await getLastfmLink(userId);
    if (link && !link.broken) {
      return { content: `🎧 ${i18n.__mf("lastfm.alreadyLinked", named(link))}`, components: [linkRow(i18n.__("lastfm.relinkButton"))] };
    }
    return { content: `🔗 ${i18n.__("lastfm.linkPrompt")}`, components: [linkRow(i18n.__("lastfm.linkButton"))] };
  }

  if (sub === "unlink") {
    const link = await getLastfmLink(userId);
    if (!link || !(await unlinkLastfm(userId))) return notLinked();
    return {
      content: `🗑️ ${i18n.__mf("lastfm.unlinked", { name: safeText(link.name, 60) })}`,
      components: [linkRow(i18n.__("lastfm.appsButton"), LASTFM_APPS_URL)]
    };
  }

  if (sub === "scrobbling") {
    const enabled = interaction.options.getBoolean("enabled", true);
    if (!(await setScrobbling(userId, enabled))) return notLinked();
    const link = await getLastfmLink(userId);
    const name = safeText(link?.name ?? "", 60);
    return { content: enabled ? `✅ ${i18n.__mf("lastfm.scrobblingOn", { name })}` : `⏸️ ${i18n.__mf("lastfm.scrobblingOff", { name })}` };
  }

  // status
  const link = await getLastfmLink(userId);
  if (!link) return notLinked();
  if (link.broken) {
    return {
      content: `⚠️ ${i18n.__mf("lastfm.statusBroken", { name: safeText(link.name, 60) })}`,
      components: [linkRow(i18n.__("lastfm.relinkButton"))]
    };
  }
  const line = link.scrobbling
    ? `🎧 ${i18n.__mf("lastfm.statusOn", named(link))}`
    : `⏸️ ${i18n.__mf("lastfm.statusPaused", { ...named(link), command: mention("lastfm", "scrobbling") })}`;
  return { content: `${line}\n-# ${i18n.__("lastfm.rules")}` };
}

export default {
  data: new SlashCommandBuilder()
    .setName("lastfm")
    .setDescription(i18n.__("lastfm.description"))
    .setDescriptionLocalizations(descriptionLocalizations("lastfm.description") ?? null)
    .addSubcommand((sub) => described(sub.setName("link"), "lastfm.link.description"))
    .addSubcommand((sub) => described(sub.setName("unlink"), "lastfm.unlink.description"))
    .addSubcommand((sub) => described(sub.setName("status"), "lastfm.status.description"))
    .addSubcommand((sub) =>
      described(sub.setName("scrobbling"), "lastfm.scrobbling.description").addBooleanOption((opt) =>
        described(opt.setName("enabled"), "lastfm.enabledOption").setRequired(true)
      )
    ),
  category: "other",
  cooldown: 3,
  isAvailable: () => lastfmAvailable(),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    if (!DatabaseService.getInstance().isReady()) {
      return interaction.reply({ content: `⚠️ ${i18n.__("lastfm.error")}`, flags: EPHEMERAL });
    }
    try {
      const body = await answer(interaction.options.getSubcommand(), interaction);
      return interaction.reply({ ...body, flags: EPHEMERAL, allowedMentions: NO_PINGS });
    } catch (error) {
      console.error("[lastfm] command failed:", error);
      return interaction.reply({ content: `⚠️ ${i18n.__("lastfm.error")}`, flags: EPHEMERAL });
    }
  }
};
