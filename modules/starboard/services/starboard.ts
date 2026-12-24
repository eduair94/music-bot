import {
  ChatInputCommandInteraction,
  Client,
  Events,
  GuildBasedChannel,
  GuildTextBasedChannel,
  Message,
  MessageFlags,
  MessageReaction,
  PartialMessage,
  PartialMessageReaction,
  PermissionFlagsBits
} from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { missingBotPermissions, missingPermissionsMessage } from "../../../utils/checkPermissions";
import { localeForGuild } from "../../../utils/guildLocale";
import { i18n, runWithLocale } from "../../../utils/i18n";
import { replyPrivately } from "../../../utils/safeReply";
import { isModuleDisabled } from "../../../utils/serverRules";
import { TtlCache } from "../../../utils/ttlCache";
import { StarboardConfig, type IStarboardConfig } from "../models/StarboardConfig";
import { StarboardEntry, type IStarboardEntry } from "../models/StarboardEntry";
import { renderSettings } from "./starboardCard";
import {
  channelCounts,
  countStars,
  DEFAULT_EMOJI,
  DEFAULT_THRESHOLD,
  displayEmoji,
  emojiMatches,
  headerLine,
  nsfwAllowed,
  parseStarEmoji,
  shouldFetchReactors,
  starboardAction
} from "./starboardLogic";

/**
 * The starboard: once a message gets enough of the server's star emoji, it
 * is reposted in the board channel as a header line ("⭐ 5 · #general ·
 * Jump to message") and a Discord forward of the message itself. Forwarding
 * needs no Message Content intent: Discord copies the message, Bypass never
 * reads it. Later stars edit the count; dropping below the threshold takes
 * the post down (unless the server keeps posts).
 *
 * Listens to reactions on the primary only (one board post per server even
 * with several Bypass bots there). Needs the GuildMessageReactions intent and
 * the Message/Reaction/User partials (manifest), so stars on messages from
 * before a restart count too.
 */

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_MENTIONS = { parse: [] as never[] };
const MODULE = "starboard";
/** Reactions are frequent: a server's settings are read at most once a minute (setup changes clear it). */
const configs = new TtlCache<IStarboardConfig | null>(60_000, 5_000);

function configOf(guildId: string): Promise<IStarboardConfig | null> {
  return configs.remember(guildId, () => StarboardConfig.findOne({ guildId }).lean<IStarboardConfig>().exec());
}

/** Drop the cached settings after a change (a zero lifetime expires at once). */
function forgetConfig(guildId: string): void {
  configs.set(guildId, null, 0);
}

// ---------------------------------------------------------------- events

/** One evaluation per message at a time, so simultaneous stars can't post it twice. */
const chains = new Map<string, Promise<void>>();

function serialize(key: string, task: () => Promise<void>): Promise<void> {
  const run = (chains.get(key) ?? Promise.resolve()).then(task, task).catch((error) => {
    console.warn(`[Starboard] Could not update ${key}:`, (error as Error)?.message ?? error);
  });
  chains.set(key, run);
  void run.finally(() => {
    if (chains.get(key) === run) chains.delete(key);
  });
  return run;
}

function isNsfw(channel: GuildBasedChannel | null | undefined): boolean {
  if (!channel) return false;
  if (channel.isThread()) return isNsfw(channel.parent);
  return "nsfw" in channel && Boolean(channel.nsfw);
}

type AnyMessage = Message | PartialMessage;
type AnyReaction = MessageReaction | PartialMessageReaction;

/**
 * A star was added or removed (or every reaction cleared: `reaction` null,
 * zero stars). Cheap checks first, from the event alone; the message is
 * fetched only when it may matter.
 */
async function onStarChange(client: Client<true>, message: AnyMessage, emoji: { id: string | null; name: string | null }, reaction: AnyReaction | null): Promise<void> {
  const guildId = message.guildId;
  if (!guildId) return;
  const config = await configOf(guildId);
  if (!config?.enabled || !config.channelId || !emojiMatches(config.emoji, emoji)) return;
  const channel = message.channel;
  const parentId = channel && !channel.isDMBased() && channel.isThread() ? channel.parentId : null;
  if (!channelCounts({ channelId: config.channelId, ignoredChannelIds: config.ignoredChannelIds }, message.channelId, parentId)) return;
  if (await isModuleDisabled(guildId, MODULE)) return;
  await serialize(message.id, () => evaluate(client, config, message, reaction));
}

async function evaluate(client: Client<true>, config: IStarboardConfig, message: AnyMessage, reaction: AnyReaction | null): Promise<void> {
  const full = message.partial ? await message.fetch().catch(() => null) : message;
  if (!full || !full.inGuild() || full.system || full.author.id === client.user.id) return;
  const entry = await StarboardEntry.findOne({ guildId: full.guildId, sourceMessageId: full.id }).lean<IStarboardEntry>().exec();

  let stars = 0;
  if (reaction) {
    const current = reaction.partial ? await reaction.fetch().catch(() => null) : reaction;
    const raw = current?.count ?? 0;
    const reactors =
      current && shouldFetchReactors(raw, config.threshold, Boolean(entry))
        ? await current.users
            .fetch({ limit: 100 })
            .then((users) => [...users.values()].map((u) => ({ id: u.id, bot: u.bot })))
            .catch(() => null)
        : null;
    stars = countStars({ raw, reactors, authorId: full.author.id, selfStar: config.selfStar });
  }

  const action = starboardAction({ stars, threshold: config.threshold, posted: Boolean(entry), removeBelow: config.removeBelow, current: entry?.stars });
  if (action === "post") return post(config, full, stars);
  if (action === "update" && entry) return update(client, config, entry, full, stars);
  if (action === "remove" && entry) return remove(client, entry);
}

async function header(guild: Message<true>["guild"], config: Pick<IStarboardConfig, "emoji">, message: Message<true>, stars: number): Promise<string> {
  const locale = await localeForGuild(guild);
  return runWithLocale(locale, () =>
    headerLine({ emoji: config.emoji, stars, channelId: message.channelId, url: message.url, jumpLabel: i18n.__("starboard.jump") })
  );
}

function boardChannel(client: Client, channelId: string): GuildTextBasedChannel | null {
  const channel = client.channels.cache.get(channelId);
  return channel && channel.isTextBased() && !channel.isDMBased() ? (channel as GuildTextBasedChannel) : null;
}

/** Header line, then the forwarded message; both or neither. */
async function post(config: IStarboardConfig, message: Message<true>, stars: number): Promise<void> {
  const guild = message.guild;
  const board = boardChannel(message.client, config.channelId!);
  if (!board) return;
  const missing = missingBotPermissions(guild, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages], board);
  if (missing.length) {
    console.warn(`[Starboard] Missing ${missing.join(", ")} in the board of ${guild.id}`);
    return;
  }
  if (!nsfwAllowed(isNsfw(message.channel), config.allowNsfw, isNsfw(board))) return;

  const top = await board.send({ content: await header(guild, config, message, stars), allowedMentions: NO_MENTIONS }).catch((error) => {
    console.warn(`[Starboard] Could not post in ${board.id}:`, (error as Error)?.message ?? error);
    return null;
  });
  if (!top) return;
  const forward = await message.forward(board).catch((error) => {
    console.warn(`[Starboard] Could not forward ${message.id}:`, (error as Error)?.message ?? error);
    return null;
  });
  if (!forward) {
    await top.delete().catch(() => undefined);
    return;
  }
  try {
    await StarboardEntry.create({
      guildId: guild.id,
      sourceChannelId: message.channelId,
      sourceMessageId: message.id,
      authorId: message.author.id,
      boardChannelId: board.id,
      headerMessageId: top.id,
      forwardMessageId: forward.id,
      stars
    });
  } catch (error) {
    // Posted already (another process, or a stale read): keep the first post, drop this one.
    await Promise.all([top.delete().catch(() => undefined), forward.delete().catch(() => undefined)]);
    if ((error as { code?: number })?.code !== 11000) throw error;
  }
}

async function update(client: Client, config: IStarboardConfig, entry: IStarboardEntry, message: Message<true>, stars: number): Promise<void> {
  const board = boardChannel(client, entry.boardChannelId);
  if (board) {
    await board.messages
      .edit(entry.headerMessageId, { content: await header(message.guild, config, message, stars), allowedMentions: NO_MENTIONS })
      .catch((error) => console.warn(`[Starboard] Could not edit the header of ${entry.sourceMessageId}:`, (error as Error)?.message ?? error));
  }
  await StarboardEntry.updateOne({ guildId: entry.guildId, sourceMessageId: entry.sourceMessageId }, { $set: { stars } });
}

async function remove(client: Client, entry: IStarboardEntry): Promise<void> {
  const board = boardChannel(client, entry.boardChannelId);
  if (board) {
    const ids = [entry.headerMessageId, entry.forwardMessageId].filter((id): id is string => Boolean(id));
    await Promise.all(ids.map((id) => board.messages.delete(id).catch(() => undefined)));
  }
  await StarboardEntry.deleteOne({ guildId: entry.guildId, sourceMessageId: entry.sourceMessageId });
}

/** Attach the reaction listeners (primary only, see index.ts). */
export function listen(client: Client): void {
  const ready = () => client as Client<true>;
  const handle = (task: Promise<void>) => void task.catch((error) => console.warn("[Starboard] Reaction failed:", (error as Error)?.message ?? error));
  client.on(Events.MessageReactionAdd, (reaction) => handle(onStarChange(ready(), reaction.message, reaction.emoji, reaction)));
  client.on(Events.MessageReactionRemove, (reaction) => handle(onStarChange(ready(), reaction.message, reaction.emoji, reaction)));
  client.on(Events.MessageReactionRemoveEmoji, (reaction) => handle(onStarChange(ready(), reaction.message, reaction.emoji, null)));
  client.on(Events.MessageReactionRemoveAll, (message, reactions) => {
    // Cleared: evaluate once with no stars; the emoji is the configured one when it was among them, else nothing changes.
    for (const reaction of reactions.values()) handle(onStarChange(ready(), message, reaction.emoji, null));
  });
}

// -------------------------------------------------------------- commands

export async function setupCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const channel = interaction.options.getChannel("channel", true) as GuildTextBasedChannel;
  const input = interaction.options.getString("emoji");
  const emoji = input === null ? parseStarEmoji(DEFAULT_EMOJI) : parseStarEmoji(input);
  if (!emoji) return replyPrivately(interaction, `⚠️ ${i18n.__mf("starboard.badEmoji", { input: (input ?? "").slice(0, 40) })}`);
  const missing = missingBotPermissions(interaction.guild, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages], channel);
  if (missing.length) return replyPrivately(interaction, missingPermissionsMessage(missing));

  // Running setup again changes only what it is given; the rest keeps its value (defaults the first time).
  const given = {
    emoji: input === null ? undefined : emoji.stored,
    threshold: interaction.options.getInteger("threshold") ?? undefined,
    selfStar: interaction.options.getBoolean("self_star") ?? undefined,
    allowNsfw: interaction.options.getBoolean("nsfw") ?? undefined,
    removeBelow: interaction.options.getBoolean("remove_below") ?? undefined
  };
  const defaults = { emoji: emoji.stored, threshold: DEFAULT_THRESHOLD, selfStar: false, allowNsfw: false, removeBelow: true };
  const set = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));
  const onInsert = Object.fromEntries(Object.entries(defaults).filter(([key]) => !(key in set)));
  const config = await StarboardConfig.findOneAndUpdate(
    { guildId: interaction.guildId },
    { $set: { enabled: true, channelId: channel.id, ...set }, $setOnInsert: onInsert },
    { upsert: true, returnDocument: "after" }
  ).lean<IStarboardConfig>();
  forgetConfig(interaction.guildId);
  const shown = displayEmoji(config!.emoji);
  const lines = [`${shown} ${i18n.__mf("starboard.setupDone", { threshold: config!.threshold, emoji: shown, channel: `<#${channel.id}>` })}`];
  if (config!.allowNsfw && !isNsfw(channel)) lines.push(`🔞 ${i18n.__mf("starboard.nsfwNeedsRestrictedBoard", { channel: `<#${channel.id}>` })}`);
  return replySettings(interaction, config!, lines);
}

async function replySettings(interaction: ChatInputCommandInteraction<"cached">, config: IStarboardConfig, lines: string[] = []): Promise<unknown> {
  return interaction.reply({ components: [renderSettings(config, lines)], flags: V2 | EPHEMERAL, allowedMentions: NO_MENTIONS });
}

export async function ignoreCommand(interaction: ChatInputCommandInteraction<"cached">, ignore: boolean): Promise<unknown> {
  const channel = interaction.options.getChannel("channel", true);
  await StarboardConfig.updateOne(
    { guildId: interaction.guildId },
    ignore ? { $addToSet: { ignoredChannelIds: channel.id } } : { $pull: { ignoredChannelIds: channel.id } },
    { upsert: true }
  );
  forgetConfig(interaction.guildId);
  const key = ignore ? "starboard.ignored" : "starboard.unignored";
  return replyPrivately(interaction, `${ignore ? "🙈" : "👀"} ${i18n.__mf(key, { channel: `<#${channel.id}>` })}`);
}

export async function settingsCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const config = await StarboardConfig.findOne({ guildId: interaction.guildId }).lean<IStarboardConfig>();
  if (!config?.channelId) {
    return replyPrivately(interaction, `${displayEmoji(DEFAULT_EMOJI)} ${i18n.__mf("starboard.notSetUp", { command: mention("starboard", "setup") })}`);
  }
  return replySettings(interaction, config);
}

export async function disableCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const result = await StarboardConfig.updateOne({ guildId: interaction.guildId, channelId: { $ne: null } }, { $set: { enabled: false } });
  forgetConfig(interaction.guildId);
  if (!result.matchedCount) {
    return replyPrivately(interaction, `ℹ️ ${i18n.__mf("starboard.notSetUp", { command: mention("starboard", "setup") })}`);
  }
  return replyPrivately(interaction, `⏸️ ${i18n.__mf("starboard.disabled", { command: mention("starboard", "setup") })}`);
}
