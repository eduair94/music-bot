import {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  Client,
  ContainerBuilder,
  Guild,
  GuildMember,
  GuildTextBasedChannel,
  MessageFlags,
  PermissionFlagsBits,
  SnowflakeUtil
} from "discord.js";
import { Types } from "mongoose";
import { mention } from "../../../structs/commandRegistry";
import { missingBotPermissions, missingPermissionsMessage } from "../../../utils/checkPermissions";
import { truncate } from "../../../utils/format";
import { localeForGuild } from "../../../utils/guildLocale";
import { i18n, runWithLocale } from "../../../utils/i18n";
import { replyPrivately } from "../../../utils/safeReply";
import { Giveaway, type IGiveaway } from "../models/Giveaway";
import { ACCENT, cardOf, renderCard } from "./giveawayCard";
import {
  accountAgeDays,
  entriesFor,
  entryRefusal,
  MAX_DRAW_ROUNDS,
  parseGiveawayRef,
  pickWinners,
  type EntryRefusal
} from "./giveawayLogic";

/**
 * Giveaways: /giveaway start posts a card with Enter / Leave buttons; the
 * draw happens when it ends (its timer, or /giveaway end), with crypto
 * randomness and booster bonus entries; /giveaway reroll draws again among
 * those who haven't won. Everything lives in Mongo (models/Giveaway.ts), so
 * a restart loses nothing: the scheduler here picks up every running
 * giveaway this bot posted and ends the overdue ones.
 */

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_MENTIONS = { parse: [] as never[] };
/** The scheduler looks this often for giveaways ending soon (and overdue ones after a restart). */
const SWEEP_MS = 30_000;
/** Entering edits the card's count at most this often. */
const CARD_REFRESH_MS = 4_000;
/** Ending one after another after a restart, this far apart, so the gateway isn't flooded. */
const OVERDUE_GAP_MS = 1_500;

// --------------------------------------------------------------- lookups

function byRef(guildId: string, input: string) {
  const ref = parseGiveawayRef(input);
  if (!ref) return null;
  return ref.kind === "id" ? Giveaway.findOne({ _id: ref.id, guildId }).lean() : Giveaway.findOne({ guildId, messageId: ref.messageId }).lean();
}

/** The card's channel, when this bot can still see it. */
function channelOf(client: Client, g: Pick<IGiveaway, "channelId">): GuildTextBasedChannel | null {
  const channel = client.channels.cache.get(g.channelId);
  return channel && channel.isTextBased() && !channel.isDMBased() ? (channel as GuildTextBasedChannel) : null;
}

/** Re-render the card in the server's language; a deleted card or lost permission only means nobody sees it. */
async function editCard(client: Client, g: IGiveaway): Promise<void> {
  const channel = channelOf(client, g);
  if (!channel || !g.messageId) return;
  const locale = await localeForGuild(channel.guild);
  const card = runWithLocale(locale, () => renderCard(cardOf(g)));
  await channel.messages.edit(g.messageId, { components: [card], flags: V2, allowedMentions: NO_MENTIONS }).catch((error) => {
    console.warn(`[Giveaways] Could not edit the card of ${g._id}:`, (error as Error)?.message ?? error);
  });
}

const pendingRefresh = new Map<string, NodeJS.Timeout>();

/** Many people enter at once: the count on the card follows a few seconds later, in one edit. */
function refreshSoon(client: Client, id: string): void {
  if (pendingRefresh.has(id)) return;
  const timer = setTimeout(() => {
    pendingRefresh.delete(id);
    void Giveaway.findById(id)
      .lean()
      .then((g) => (g && g.status === "active" ? editCard(client, g) : undefined))
      .catch((error) => console.warn("[Giveaways] Refresh failed:", (error as Error)?.message ?? error));
  }, CARD_REFRESH_MS);
  timer.unref?.();
  pendingRefresh.set(id, timer);
}

// ----------------------------------------------------------------- start

export interface StartOptions {
  prize: string;
  durationMs: number;
  winners: number;
  channel: GuildTextBasedChannel;
  requiredRoleId: string | null;
  minAccountAgeDays: number;
  boosterBonus: number;
}

export async function startGiveaway(interaction: ChatInputCommandInteraction<"cached">, options: StartOptions): Promise<unknown> {
  const { channel } = options;
  const send = channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  const missing = missingBotPermissions(interaction.guild, [PermissionFlagsBits.ViewChannel, send], channel);
  if (missing.length) return replyPrivately(interaction, missingPermissionsMessage(missing));

  await interaction.deferReply({ flags: EPHEMERAL });
  const doc = await Giveaway.create({
    guildId: interaction.guildId,
    channelId: channel.id,
    botId: interaction.client.user.id,
    hostId: interaction.user.id,
    prize: options.prize,
    winnerCount: options.winners,
    endsAt: new Date(Date.now() + options.durationMs),
    requiredRoleId: options.requiredRoleId,
    minAccountAgeDays: options.minAccountAgeDays,
    boosterBonus: options.boosterBonus
  });
  const g = doc.toObject() as IGiveaway;
  const locale = await localeForGuild(interaction.guild);
  const card = runWithLocale(locale, () => renderCard(cardOf(g)));
  const message = await channel.send({ components: [card], flags: V2, allowedMentions: NO_MENTIONS }).catch((error) => {
    console.warn(`[Giveaways] Could not post in ${channel.id}:`, (error as Error)?.message ?? error);
    return null;
  });
  if (!message) {
    await Giveaway.deleteOne({ _id: g._id });
    return interaction.editReply({ content: `⚠️ ${i18n.__("giveaways.postFailed")}` });
  }
  await Giveaway.updateOne({ _id: g._id }, { $set: { messageId: message.id } });
  scheduleIfSoon(interaction.client, g);
  const end = Math.floor(g.endsAt.getTime() / 1000);
  return interaction.editReply({
    content: `🎉 ${i18n.__mf("giveaways.started", { prize: `**${truncate(options.prize, 100)}**`, channel: message.url, time: `<t:${end}:R>` })}`
  });
}

// ---------------------------------------------------------- enter, leave

const REFUSAL_TEXT: Record<EntryRefusal, (g: Pick<IGiveaway, "requiredRoleId" | "minAccountAgeDays">, member: GuildMember) => string> = {
  bot: () => `🤖 ${i18n.__("giveaways.enter.bot")}`,
  role: (g) => `🔒 ${i18n.__mf("giveaways.enter.needsRole", { role: `<@&${g.requiredRoleId}>` })}`,
  accountAge: (g, member) =>
    `⏳ ${i18n.__mf("giveaways.enter.accountTooNew", {
      days: g.minAccountAgeDays,
      age: accountAgeDays(SnowflakeUtil.timestampFrom(member.id), Date.now())
    })}`
};

/** The Enter / Leave buttons (`giveaways:enter:<id>`, `giveaways:leave:<id>`). */
export async function onButton(interaction: ButtonInteraction<"cached">, action: string, id: string): Promise<unknown> {
  if (!Types.ObjectId.isValid(id)) return replyPrivately(interaction, `⚠️ ${i18n.__("giveaways.notFound")}`);
  const g = await Giveaway.findOne({ _id: id, guildId: interaction.guildId }, { entrants: 0 }).lean();
  if (!g) return replyPrivately(interaction, `⚠️ ${i18n.__("giveaways.notFound")}`);
  if (g.status !== "active" || g.endsAt.getTime() <= Date.now()) return replyPrivately(interaction, `⌛ ${i18n.__("giveaways.enter.over")}`);
  const userId = interaction.user.id;

  if (action === "leave") {
    const left = await Giveaway.updateOne(
      { _id: id, status: "active", "entrants.userId": userId },
      { $pull: { entrants: { userId } }, $inc: { entrantCount: -1 } }
    );
    if (!left.modifiedCount) return replyPrivately(interaction, `ℹ️ ${i18n.__("giveaways.enter.notIn")}`);
    refreshSoon(interaction.client, id);
    return replyPrivately(interaction, `👋 ${i18n.__("giveaways.enter.left")}`);
  }

  const member = interaction.member;
  const refusal = entryRefusal(
    { isBot: interaction.user.bot, roleIds: [...member.roles.cache.keys()], accountCreatedAt: interaction.user.createdTimestamp },
    { requiredRoleId: g.requiredRoleId, minAccountAgeDays: g.minAccountAgeDays },
    Date.now()
  );
  if (refusal) return replyPrivately(interaction, REFUSAL_TEXT[refusal](g, member));

  const entries = entriesFor(Boolean(member.premiumSinceTimestamp), g.boosterBonus);
  const joined = await Giveaway.updateOne(
    { _id: id, status: "active", "entrants.userId": { $ne: userId } },
    { $push: { entrants: { userId, entries } }, $inc: { entrantCount: 1 } }
  );
  if (!joined.modifiedCount) return replyPrivately(interaction, `✅ ${i18n.__("giveaways.enter.already")}`);
  refreshSoon(interaction.client, id);
  const text = entries > 1 ? i18n.__mf("giveaways.enter.joinedBonus", { entries }) : i18n.__("giveaways.enter.joined");
  return replyPrivately(interaction, `🎉 ${text}`);
}

// ------------------------------------------------------------------ draw

/**
 * Draw `count` winners among the entrants not in `exclude`. Each pick is
 * checked against the server as it is now: someone who left, or lost the
 * required role since entering, is skipped and replaced (a few rounds at
 * most, so a huge giveaway never turns into thousands of lookups).
 */
async function draw(guild: Guild | undefined, g: IGiveaway, count: number, exclude: Set<string>): Promise<string[]> {
  const winners: string[] = [];
  for (let round = 0; round < MAX_DRAW_ROUNDS && winners.length < count; round++) {
    const picks = pickWinners(g.entrants, count - winners.length, exclude);
    if (!picks.length) break;
    for (const userId of picks) {
      exclude.add(userId);
      if (!guild || (await stillEligible(guild, g, userId))) winners.push(userId);
    }
  }
  return winners;
}

async function stillEligible(guild: Guild, g: IGiveaway, userId: string): Promise<boolean> {
  const member = await guild.members.fetch({ user: userId }).catch(() => null);
  if (!member) return false;
  return !g.requiredRoleId || member.roles.cache.has(g.requiredRoleId);
}

/** Post the result under the card, mentioning only the winners. */
async function announce(client: Client, g: IGiveaway, winners: string[], kind: "end" | "reroll"): Promise<void> {
  const channel = channelOf(client, g);
  if (!channel) return;
  const locale = await localeForGuild(channel.guild);
  const prize = `**${truncate(g.prize, 150)}**`;
  const users = winners.map((id) => `<@${id}>`).join(", ");
  const content = runWithLocale(locale, () => {
    if (!winners.length) return `💤 ${i18n.__mf(kind === "end" ? "giveaways.announce.noWinners" : "giveaways.announce.noneLeft", { prize })}`;
    return `🎉 ${i18n.__mf(kind === "end" ? "giveaways.announce.winners" : "giveaways.announce.rerolled", { users, prize })}`;
  });
  await channel
    .send({
      content,
      allowedMentions: { users: winners },
      ...(g.messageId ? { reply: { messageReference: g.messageId, failIfNotExists: false } } : {})
    })
    .catch((error) => console.warn(`[Giveaways] Could not announce ${g._id}:`, (error as Error)?.message ?? error));
}

/**
 * End a running giveaway: draw, store the result (only one ender wins the
 * race: the timer and /giveaway end can't both draw), edit the card and
 * announce. Null when it had already ended.
 */
export async function endGiveaway(client: Client, id: Types.ObjectId | string, endedBy: string): Promise<IGiveaway | null> {
  const g = await Giveaway.findOne({ _id: id, status: "active" }).lean();
  if (!g) return null;
  const guild = client.guilds.cache.get(g.guildId);
  const winners = await draw(guild, g, g.winnerCount, new Set());
  const endedAt = new Date();
  const stored = await Giveaway.updateOne({ _id: g._id, status: "active" }, { $set: { status: "ended", winners, endedAt, endedBy } });
  if (!stored.modifiedCount) return null;
  const ended: IGiveaway = { ...g, status: "ended", winners, endedAt, endedBy };
  await editCard(client, ended);
  await announce(client, ended, winners, "end");
  console.log(`[Giveaways] Ended ${g._id} in ${g.guildId}: ${winners.length}/${g.winnerCount} winners from ${g.entrantCount} entrants`);
  return ended;
}

// -------------------------------------------------------------- commands

async function findForCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<IGiveaway | null> {
  const g = await byRef(interaction.guildId, interaction.options.getString("giveaway", true));
  if (!g) await replyPrivately(interaction, `⚠️ ${i18n.__("giveaways.notFound")}`);
  return g;
}

export async function endCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const g = await findForCommand(interaction);
  if (!g) return;
  if (g.status !== "active") return replyPrivately(interaction, `⌛ ${i18n.__("giveaways.alreadyEnded")}`);
  await interaction.deferReply({ flags: EPHEMERAL });
  const ended = await endGiveaway(interaction.client, g._id, interaction.user.id);
  const prize = `**${truncate(g.prize, 100)}**`;
  return interaction.editReply({
    content: ended ? `✅ ${i18n.__mf("giveaways.endedNow", { prize })}` : `⌛ ${i18n.__("giveaways.alreadyEnded")}`
  });
}

export async function rerollCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const g = await findForCommand(interaction);
  if (!g) return;
  if (g.status !== "ended") {
    return replyPrivately(interaction, `⏳ ${i18n.__mf("giveaways.stillRunning", { command: mention("giveaway", "end") })}`);
  }
  await interaction.deferReply({ flags: EPHEMERAL });
  const count = interaction.options.getInteger("winners") ?? 1;
  const winners = await draw(interaction.guild, g, count, new Set([...g.winners, ...g.rerolled]));
  if (winners.length) {
    await Giveaway.updateOne({ _id: g._id }, { $push: { rerolled: { $each: winners } } });
    await editCard(interaction.client, { ...g, rerolled: [...g.rerolled, ...winners] });
  }
  await announce(interaction.client, g, winners, "reroll");
  const prize = `**${truncate(g.prize, 100)}**`;
  return interaction.editReply({
    content: winners.length ? `🔁 ${i18n.__mf("giveaways.rerolledNow", { prize })}` : `💤 ${i18n.__mf("giveaways.announce.noneLeft", { prize })}`
  });
}

export async function deleteCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const g = await findForCommand(interaction);
  if (!g) return;
  await Giveaway.deleteOne({ _id: g._id });
  const channel = channelOf(interaction.client, g);
  if (channel && g.messageId) await channel.messages.delete(g.messageId).catch(() => undefined);
  return replyPrivately(interaction, `🗑️ ${i18n.__mf("giveaways.deleted", { prize: `**${truncate(g.prize, 100)}**` })}`);
}

const LIST_LIMIT = 15;

export async function listCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const running = await Giveaway.find({ guildId: interaction.guildId, status: "active" }, { entrants: 0 })
    .sort({ endsAt: 1 })
    .limit(LIST_LIMIT)
    .lean();
  if (!running.length) {
    return replyPrivately(interaction, `🎉 ${i18n.__mf("giveaways.list.empty", { command: mention("giveaway", "start") })}`);
  }
  const rows = running.map((g) => {
    const end = Math.floor(g.endsAt.getTime() / 1000);
    const where = g.messageId ? `https://discord.com/channels/${g.guildId}/${g.channelId}/${g.messageId}` : `<#${g.channelId}>`;
    return `- **${truncate(g.prize, 80)}** · ${where}\n  -# ${i18n.__mf("giveaways.list.row", { time: `<t:${end}:R>`, count: g.entrantCount, winners: g.winnerCount })}`;
  });
  const card = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((t) => t.setContent([`### 🎉 ${i18n.__("giveaways.list.title")}`, ...rows].join("\n")));
  return interaction.reply({ components: [card], flags: V2 | EPHEMERAL, allowedMentions: NO_MENTIONS });
}

/** /giveaway end, reroll and delete: the server's giveaways that fit the subcommand. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  if (!interaction.guildId) return interaction.respond([]);
  const sub = interaction.options.getSubcommand(false);
  const status = sub === "end" ? "active" : sub === "reroll" ? "ended" : undefined;
  const typed = interaction.options.getFocused().toLowerCase();
  const found = await Giveaway.find({ guildId: interaction.guildId, ...(status ? { status } : {}) }, { prize: 1, status: 1, endsAt: 1 })
    .sort({ endsAt: -1 })
    .limit(50)
    .lean();
  const now = Date.now();
  const choices = found
    .filter((g) => !typed || g.prize.toLowerCase().includes(typed))
    .slice(0, 25)
    .map((g) => {
      const state = g.status === "active" ? i18n.__mf("giveaways.autocomplete.running", { time: shortSpan(g.endsAt.getTime() - now) }) : i18n.__("giveaways.autocomplete.ended");
      return { name: truncate(`🎉 ${g.prize} · ${state}`, 100), value: String(g._id) };
    });
  return interaction.respond(choices);
}

/** "3d", "5h", "12m": how long until a running giveaway ends, for the autocomplete (no timestamps there). */
function shortSpan(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

// ------------------------------------------------------------- scheduler

const scheduled = new Map<string, NodeJS.Timeout>();

/** Arm the end timer of a giveaway that ends before the next sweep; later ones wait for it. */
function scheduleIfSoon(client: Client, g: Pick<IGiveaway, "_id" | "endsAt">): void {
  const id = String(g._id);
  const wait = g.endsAt.getTime() - Date.now();
  if (scheduled.has(id) || wait > SWEEP_MS * 2) return;
  const timer = setTimeout(() => {
    scheduled.delete(id);
    void endGiveaway(client, id, "timer").catch((error) => console.error(`[Giveaways] Could not end ${id}:`, error));
  }, Math.max(0, wait));
  timer.unref?.();
  scheduled.set(id, timer);
}

async function sweep(client: Client<true>): Promise<void> {
  const soon = await Giveaway.find(
    { status: "active", botId: client.user.id, endsAt: { $lte: new Date(Date.now() + SWEEP_MS * 2) } },
    { _id: 1, endsAt: 1 }
  )
    .sort({ endsAt: 1 })
    .limit(200)
    .lean();
  let overdue = 0;
  for (const g of soon) {
    // After downtime, the overdue ones end one by one rather than all in the same instant.
    if (g.endsAt.getTime() <= Date.now() && !scheduled.has(String(g._id))) {
      scheduleIfSoon(client, { _id: g._id, endsAt: new Date(Date.now() + overdue++ * OVERDUE_GAP_MS) });
    } else scheduleIfSoon(client, g);
  }
}

/**
 * Keep ending this bot's giveaways on time: a sweep now (overdue ones from
 * before a restart) and every 30 s, arming a timer for each that ends before
 * the next sweep. Idempotent per giveaway; ending is atomic in Mongo.
 */
export function startScheduler(client: Client<true>): void {
  const run = () => void sweep(client).catch((error) => console.error("[Giveaways] Sweep failed:", error));
  run();
  setInterval(run, SWEEP_MS).unref();
}
