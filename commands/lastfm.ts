import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import { DatabaseService } from "../services/database";
import { LISTENBRAINZ_TOKEN_URL, looksLikeToken, validateToken } from "../services/lastfm/listenbrainz";
import { listenbrainzAccounts } from "../services/lastfm/listenbrainzStore";
import { getLastfmLink, setScrobbling, unlinkLastfm, type LastfmLink } from "../services/lastfm/store";
import { LASTFM_APPS_URL, LASTFM_START_PATH } from "../shared/lastfm";
import { lastfmAvailable } from "../shared/lastfmServer";
import { linkedAccountsKeyConfigured } from "../shared/linkedAccountsServer";
import { SITE_URL } from "../shared/links";
import { mention } from "../structs/commandRegistry";
import { linkLabel, safeText } from "../utils/format";
import { descriptionLocalizations, i18n } from "../utils/i18n";

/**
 * /lastfm — scrobble the songs you hear with Bypass to Last.fm and/or
 * ListenBrainz. Last.fm links on the site (web auth, dashboard /api/lastfm);
 * ListenBrainz links here with the user's token (/lastfm listenbrainz link),
 * checked with ListenBrainz and stored encrypted, never echoed or logged.
 * The player side is services/lastfm. Everything here answers privately.
 * Shown once LINKED_ACCOUNTS_KEY is set; the Last.fm subcommands also need
 * LASTFM_API_KEY and LASTFM_API_SECRET and say so until then.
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

const listenbrainzProfile = (name: string) => `https://listenbrainz.org/user/${encodeURIComponent(name)}/`;
const lbNamed = (name: string) => ({ name: linkLabel(name, 60), url: listenbrainzProfile(name) });

function lbNotLinked() {
  return { content: `🔗 ${i18n.__mf("lastfm.listenbrainz.notLinked", { command: mention("lastfm", "listenbrainz link") })}` };
}

/** /lastfm listenbrainz link|unlink|status. */
async function listenbrainz(sub: string, interaction: ChatInputCommandInteraction) {
  const userId = interaction.user.id;
  const tokenRow = () => linkRow(i18n.__("lastfm.listenbrainz.tokenButton"), LISTENBRAINZ_TOKEN_URL);

  if (sub === "link") {
    const token = interaction.options.getString("token", true).trim();
    if (!looksLikeToken(token)) return { content: `⚠️ ${i18n.__("lastfm.listenbrainz.badToken")}`, components: [tokenRow()] };
    const name = await validateToken(token);
    if (!name) return { content: `⚠️ ${i18n.__("lastfm.listenbrainz.invalidToken")}`, components: [tokenRow()] };
    await listenbrainzAccounts.link(userId, name, token);
    return { content: `🎧 ${i18n.__mf("lastfm.listenbrainz.linked", lbNamed(name))}\n-# ${i18n.__("lastfm.listenbrainz.rules")}` };
  }

  const link = await listenbrainzAccounts.getLink(userId);
  if (sub === "unlink") {
    if (!link || !(await listenbrainzAccounts.unlink(userId))) return lbNotLinked();
    return { content: `🗑️ ${i18n.__mf("lastfm.listenbrainz.unlinked", { name: safeText(link.name, 60) })}`, components: [tokenRow()] };
  }

  // status
  if (!link) return lbNotLinked();
  if (link.broken) {
    return {
      content: `⚠️ ${i18n.__mf("lastfm.listenbrainz.statusBroken", { name: safeText(link.name, 60), command: mention("lastfm", "listenbrainz link") })}`,
      components: [tokenRow()]
    };
  }
  return { content: `🎧 ${i18n.__mf("lastfm.listenbrainz.statusOn", lbNamed(link.name))}\n-# ${i18n.__("lastfm.listenbrainz.rules")}` };
}

function notLinked() {
  return {
    content: `🔗 ${i18n.__mf("lastfm.notLinked", { command: mention("lastfm", "link") })}`,
    components: [linkRow(i18n.__("lastfm.linkButton"))]
  };
}

async function answer(sub: string, interaction: ChatInputCommandInteraction) {
  const userId = interaction.user.id;
  if (!lastfmAvailable()) {
    return { content: `ℹ️ ${i18n.__mf("lastfm.notSetUp", { command: mention("lastfm", "listenbrainz link") })}` };
  }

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
    // Plain subcommands first, the group last: the site's catalogue test reads them in that order.
    .addSubcommand((sub) => described(sub.setName("link"), "lastfm.link.description"))
    .addSubcommand((sub) => described(sub.setName("unlink"), "lastfm.unlink.description"))
    .addSubcommand((sub) => described(sub.setName("status"), "lastfm.status.description"))
    .addSubcommand((sub) =>
      described(sub.setName("scrobbling"), "lastfm.scrobbling.description").addBooleanOption((opt) =>
        described(opt.setName("enabled"), "lastfm.enabledOption").setRequired(true)
      )
    )
    .addSubcommandGroup((group) =>
      described(group.setName("listenbrainz"), "lastfm.listenbrainz.description")
        .addSubcommand((sub) =>
          described(sub.setName("link"), "lastfm.listenbrainz.link.description").addStringOption((opt) =>
            described(opt.setName("token"), "lastfm.listenbrainz.tokenOption").setRequired(true).setMinLength(36).setMaxLength(36)
          )
        )
        .addSubcommand((sub) => described(sub.setName("unlink"), "lastfm.listenbrainz.unlink.description"))
        .addSubcommand((sub) => described(sub.setName("status"), "lastfm.listenbrainz.status.description"))
    ),
  category: "other",
  cooldown: 3,
  // ListenBrainz needs only the encryption key; Last.fm also its API account (checked per subcommand).
  isAvailable: () => lastfmAvailable() || linkedAccountsKeyConfigured(),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    if (!DatabaseService.getInstance().isReady()) {
      return interaction.reply({ content: `⚠️ ${i18n.__("lastfm.error")}`, flags: EPHEMERAL });
    }
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    // Linking asks ListenBrainz first, which can take longer than Discord's 3 s.
    const slow = group === "listenbrainz" && sub === "link";
    if (slow) await interaction.deferReply({ flags: EPHEMERAL });
    const send = (body: object) => (slow ? interaction.editReply({ ...body, allowedMentions: NO_PINGS }) : interaction.reply({ ...body, flags: EPHEMERAL, allowedMentions: NO_PINGS }));
    try {
      return await send(await (group === "listenbrainz" ? listenbrainz(sub, interaction) : answer(sub, interaction)));
    } catch (error) {
      // Never the interaction or its options here: /lastfm listenbrainz link carries a token.
      console.error(`[lastfm] ${group ?? ""} ${sub} failed:`, (error as Error)?.message ?? error);
      return send({ content: `⚠️ ${i18n.__(group === "listenbrainz" ? "lastfm.listenbrainz.error" : "lastfm.error")}` });
    }
  }
};
