import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorSpacingSize,
  StringSelectMenuBuilder
} from "discord.js";
import { CommandCategory } from "../interfaces/Command";
import { type ClipId } from "../shared/clips";
import { botSiteLink, trackedInviteUrl } from "../shared/growth";
import { PATREON_URL, SITE_URL, SUPPORT_INVITE_URL, TOPGG_VOTE_URL } from "../shared/links";
import { categoryOf, commandId, commands, mention } from "../structs/commandRegistry";
import { registerComponentHandler } from "../structs/componentRouter";
import { addClip, withClipFallback } from "./clipMedia";
import { truncate } from "../utils/format";
import { commandTextKey, currentLocale, i18n, ownTranslation } from "../utils/i18n";
import { isPrimary } from "../utils/instance";

const ORDER: CommandCategory[] = [
  "music",
  "queue",
  "effects",
  "playlists",
  "info",
  "community",
  "economy",
  "moderation",
  "ai",
  "settings",
  "premium",
  "other"
];
const ICON: Record<CommandCategory, string> = {
  music: "🎵",
  queue: "📜",
  effects: "🎛️",
  playlists: "💾",
  info: "🎤",
  settings: "⚙️",
  community: "🏆",
  economy: "🪙",
  moderation: "🛡️",
  ai: "🤖",
  premium: "⭐",
  other: "🧩"
};

/** The clip shown at the top of a category page: what its commands look like in use. */
const CATEGORY_CLIP: Partial<Record<CommandCategory, ClipId>> = {
  music: "first-song",
  queue: "panel",
  info: "lyrics",
  other: "guess"
};

/**
 * Translated description for "<name>.description" (a command, or
 * "<command>.<subcommand>" for a subcommand), else the builder's English.
 * Reads the catalogs directly: i18n.__ on a missing nested key writes it into
 * the in-memory catalog, which can replace a string parent with an object.
 */
function describe(name: string, fallback: string): string {
  // A command whose strings live under another namespace (/station: "stations.*") is found by its English text.
  const own = `${name}.description`;
  const key = ownTranslation("en", own) ? own : commandTextKey(name.split(".")[0], fallback) ?? own;
  return ownTranslation(currentLocale(), key) ?? ownTranslation("en", key) ?? fallback;
}

/** Shortcuts for saving and playing music in the two long playlist menus. */
const PLAYLIST_SHORTCUTS = new Set(["create", "save", "import", "add", "addcurrent", "load", "play"]);

/** Each subcommand as its own clickable mention; plain commands as one line. */
function linesFor(category: CommandCategory): string[] {
  const lines: string[] = [];
  for (const command of commands.values()) {
    if (categoryOf(command) !== category) continue;
    // Not registered with Discord (e.g. /lastfm, /follow before they are configured): not offered either.
    if (command.isAvailable && !command.isAvailable()) continue;
    const json = command.data.toJSON() as any;
    const subs = (json.options || []).filter((o: any) => o.type === 1);
    if (!subs.length || subs.length > 6) {
      lines.push(`${mention(json.name)} — ${truncate(describe(json.name, json.description), 70)}`);
      if (json.name !== "collections" && json.name !== "playlists") continue;
    }
    for (const sub of subs) {
      if (subs.length > 6 && !PLAYLIST_SHORTCUTS.has(sub.name)) continue;
      lines.push(`${mention(json.name, sub.name)} — ${truncate(describe(`${json.name}.${sub.name}`, sub.description), 70)}`);
    }
  }
  return lines.sort();
}

export function buildHelp(
  botName: string,
  category?: CommandCategory,
  withClip = true
): { components: (ContainerBuilder | ActionRowBuilder<any>)[] } {
  const container = new ContainerBuilder().setAccentColor(0xf8aa2a);
  container.addTextDisplayComponents((t) => t.setContent(`## ${i18n.__mf("helpMenu.title", { bot: botName })}`));

  if (!category) {
    const playId = commandId("play");
    const intro = playId
      ? i18n.__mf("helpMenu.intro", { playId })
      : i18n.__mf("helpMenu.intro", { playId: "0" }).replace("</play:0>", "/play");
    container.addTextDisplayComponents((t) => t.setContent(intro));
    container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    const overview = ORDER.filter((c) => linesFor(c).length > 0)
      .map((c) => `${ICON[c]} **${i18n.__(`helpMenu.category.${c}`)}** — ${i18n.__(`helpMenu.categoryDesc.${c}`)}`)
      .join("\n");
    container.addTextDisplayComponents((t) => t.setContent(overview));
    if (commands.has("guess")) {
      container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("guess.helpHint", { command: mention("guess", "start") })}`));
    }
    if (commands.has("party")) {
      container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("party.helpHint", { command: mention("party", "vote") })}`));
    }
    if (commands.has("feedback")) {
      container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("feedback.helpHint", { command: mention("feedback") })}`));
    }
  } else {
    const lines = linesFor(category);
    container.addTextDisplayComponents((t) => t.setContent(`### ${ICON[category]} ${i18n.__(`helpMenu.category.${category}`)}`));
    const clip = CATEGORY_CLIP[category];
    if (withClip && clip) addClip(container, clip);
    // A text display holds up to 4000 characters; split long categories.
    let chunk = "";
    for (const line of lines) {
      if ((chunk + "\n" + line).length > 3800) {
        const text = chunk;
        container.addTextDisplayComponents((t) => t.setContent(text));
        chunk = "";
      }
      chunk = chunk ? `${chunk}\n${line}` : line;
    }
    if (chunk) container.addTextDisplayComponents((t) => t.setContent(chunk));
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId("help:cat")
    .setPlaceholder(i18n.__("helpMenu.pick"))
    .addOptions(
      ORDER.filter((c) => linesFor(c).length > 0).map((c) => ({
        label: i18n.__(`helpMenu.category.${c}`),
        description: truncate(i18n.__(`helpMenu.categoryDesc.${c}`), 100),
        value: c,
        emoji: ICON[c],
        default: c === category
      }))
    );
  container.addActionRowComponents((row) => row.setComponents(select));
  const links = [
    new ButtonBuilder().setURL(botSiteLink(SITE_URL, "/", "help")).setLabel(i18n.__("links.website")).setStyle(ButtonStyle.Link),
    new ButtonBuilder().setURL(SUPPORT_INVITE_URL).setLabel(i18n.__("links.support")).setStyle(ButtonStyle.Link),
    new ButtonBuilder().setURL(PATREON_URL).setLabel(i18n.__("links.premium")).setStyle(ButtonStyle.Link)
  ];
  // The top.gg page 404s until the listing is approved (TOPGG_TOKEN is issued then).
  if (process.env.TOPGG_TOKEN) {
    links.splice(2, 0, new ButtonBuilder().setURL(TOPGG_VOTE_URL).setLabel(i18n.__("links.vote")).setStyle(ButtonStyle.Link));
  }
  // Add Bypass elsewhere, through the site so the join is attributed (private bots don't advertise Bypass).
  if (isPrimary) {
    links.unshift(new ButtonBuilder().setURL(trackedInviteUrl(SITE_URL, "bot-help")).setLabel(i18n.__("links.invite")).setStyle(ButtonStyle.Link));
  }
  container.addActionRowComponents((row) => row.setComponents(...links));

  return { components: [container] };
}

registerComponentHandler("help", async (interaction, args) => {
  const botName = interaction.client.user.username;
  if (args[0] === "open" && interaction.isButton()) {
    return interaction.reply({ ...buildHelp(botName), flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
  }
  if (args[0] === "cat" && interaction.isStringSelectMenu()) {
    const picked = interaction.values[0] as CommandCategory;
    const category = ORDER.includes(picked) ? picked : undefined;
    return withClipFallback((withClip) => interaction.update({ ...buildHelp(botName, category, withClip) } as any));
  }
});
