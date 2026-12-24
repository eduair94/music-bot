import {
  AutocompleteInteraction,
  ButtonInteraction,
  ChannelType,
  ChatInputCommandInteraction,
  Client,
  ContainerBuilder,
  DiscordAPIError,
  Guild,
  GuildMember,
  GuildTextBasedChannel,
  MessageFlags,
  PermissionFlagsBits,
  RepliableInteraction,
  TextChannel,
  ThreadAutoArchiveDuration,
  ThreadChannel,
  type GuildBasedChannel,
  type User
} from "discord.js";
import { Types } from "mongoose";
import { mention } from "../../../structs/commandRegistry";
import { missingBotPermissions, missingPermissionsMessage } from "../../../utils/checkPermissions";
import { safeText, truncate } from "../../../utils/format";
import { localeForGuild } from "../../../utils/guildLocale";
import { i18n, runWithLocale } from "../../../utils/i18n";
import { replyPrivately } from "../../../utils/safeReply";
import { ServerTicket, type IServerTicket, type ITicketEvent, type TicketEventAction } from "../models/ServerTicket";
import { TicketConfig, type ITicketConfig, type TicketMode } from "../models/TicketConfig";
import { cardTicket, closeModal, renderClosed, renderLogEntry, renderNote, renderPanel, renderWelcome } from "./ticketCards";
import {
  addReason,
  allowed,
  canOpen,
  cleanCloseReason,
  cleanRename,
  isStaff,
  recentRenames,
  removeReason,
  renameWait,
  ticketChannelName,
  ticketNumber,
  ticketThreadName,
  type TicketAction
} from "./ticketRules";

/**
 * Member tickets: a panel (button, or a menu of reasons) opens a private
 * thread under it (or a private channel in a category), with the opener and
 * staff in it and a welcome card with Close / Claim. Staff close, reopen,
 * claim, add or remove members and rename; the log channel gets one record
 * per event. There is no transcript: the bot can't read message content, so
 * the record is who did what and when (ServerTicket.events).
 */

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_MENTIONS = { parse: [] as never[] };
/** Discord's "Unknown Channel". */
const UNKNOWN_CHANNEL = 10003;

type Cached = RepliableInteraction<"cached">;

const THREAD_PARENT_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.ManageThreads
];
const CHANNEL_MODE_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles];
/** What the opener, staff, added members and the bot get in a ticket channel. */
const MEMBER_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles
];
const TICKET_MEMBER_ALLOW = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true } as const;

// ---------------------------------------------------------------- helpers

function configOf(guildId: string): Promise<ITicketConfig | null> {
  return TicketConfig.findOne({ guildId }).lean();
}

const isManager = (member: GuildMember) => member.permissions.has(PermissionFlagsBits.ManageGuild);

function staffMember(member: GuildMember, config: ITicketConfig | null): boolean {
  return isStaff([...member.roles.cache.keys()], config?.staffRoleIds ?? [], isManager(member));
}

/** Setup, panel and reasons: Manage Server only. */
async function requireManager(interaction: Cached): Promise<boolean> {
  if (isManager(interaction.member)) return true;
  await replyPrivately(interaction, `🔒 ${i18n.__("tickets.managersOnly")}`);
  return false;
}

/** The ticket's channel or thread (archived threads are not cached, so they are fetched). */
async function channelOf(client: Client, ticket: Pick<IServerTicket, "channelId">): Promise<GuildBasedChannel | null> {
  const cached = client.channels.cache.get(ticket.channelId);
  if (cached) return cached as GuildBasedChannel;
  return (await client.channels.fetch(ticket.channelId).catch(() => null)) as GuildBasedChannel | null;
}

function textChannelIn(guild: Guild, id: string | null): GuildTextBasedChannel | null {
  if (!id) return null;
  const channel = guild.channels.cache.get(id);
  return channel && channel.isTextBased() ? (channel as GuildTextBasedChannel) : null;
}

const event = (by: string, action: TicketEventAction, detail: string | null = null): ITicketEvent => ({ at: new Date(), by, action, detail });

const jump = (ticket: Pick<IServerTicket, "guildId" | "channelId">) => `https://discord.com/channels/${ticket.guildId}/${ticket.channelId}`;

/** One record in the log channel, in the server's language; a missing channel or permission skips it quietly. */
async function log(guild: Guild, config: ITicketConfig | null, ticket: IServerTicket, entry: ITicketEvent): Promise<void> {
  const channel = textChannelIn(guild, config?.logChannelId ?? null);
  if (!channel) return;
  if (missingBotPermissions(guild, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages], channel).length) return;
  const locale = await localeForGuild(guild);
  const card = runWithLocale(locale, () => renderLogEntry(ticket, entry));
  await channel.send({ components: [card], flags: V2, allowedMentions: NO_MENTIONS }).catch((error) => {
    console.warn(`[Tickets] Could not log in ${guild.id}:`, (error as Error)?.message ?? error);
  });
}

async function publicCard(guild: Guild, build: () => ContainerBuilder): Promise<ContainerBuilder> {
  const locale = await localeForGuild(guild);
  return runWithLocale(locale, build);
}

// ------------------------------------------------------------------ setup

export async function setupCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  if (!(await requireManager(interaction))) return;
  const guild = interaction.guild;
  const staff = interaction.options.getRole("staff_role", true);
  const logChannel = interaction.options.getChannel("log_channel") as GuildTextBasedChannel | null;
  const mode = (interaction.options.getString("mode") as TicketMode | null) ?? undefined;
  const category = interaction.options.getChannel("category");
  const maxOpen = interaction.options.getInteger("max_open") ?? undefined;
  const current = await configOf(guild.id);
  const effectiveMode: TicketMode = mode ?? current?.mode ?? "thread";

  if (logChannel) {
    const missing = missingBotPermissions(guild, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages], logChannel);
    if (missing.length) return replyPrivately(interaction, missingPermissionsMessage(missing));
  }
  if (effectiveMode === "channel") {
    const parent = category ?? (current?.categoryId ? guild.channels.cache.get(current.categoryId) : null) ?? null;
    const missing = missingBotPermissions(guild, CHANNEL_MODE_PERMISSIONS, parent);
    if (missing.length) return replyPrivately(interaction, missingPermissionsMessage(missing));
  }

  const config = await TicketConfig.findOneAndUpdate(
    { guildId: guild.id },
    {
      $set: {
        staffRoleIds: staff.id === guild.id ? [] : [staff.id],
        ...(logChannel ? { logChannelId: logChannel.id } : {}),
        ...(mode ? { mode } : {}),
        ...(category ? { categoryId: category.id } : {}),
        ...(maxOpen ? { maxOpen } : {})
      }
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  ).lean();
  if (!config) return;

  const lines = [
    `### 🎫 ${i18n.__("tickets.setup.title")}`,
    `- ${i18n.__mf("tickets.setup.staff", { role: config.staffRoleIds.length ? `<@&${config.staffRoleIds[0]}>` : i18n.__("tickets.setup.managersOnly") })}`,
    `- ${i18n.__mf("tickets.setup.mode", { mode: i18n.__(`tickets.mode.${config.mode}`) })}`,
    ...(config.mode === "channel"
      ? [`- ${i18n.__mf("tickets.setup.category", { category: config.categoryId ? `<#${config.categoryId}>` : i18n.__("tickets.setup.none") })}`]
      : []),
    `- ${i18n.__mf("tickets.setup.log", { channel: config.logChannelId ? `<#${config.logChannelId}>` : i18n.__("tickets.setup.none") })}`,
    `- ${i18n.__mf("tickets.setup.maxOpen", { count: config.maxOpen })}`
  ];
  const notes = [`-# ${i18n.__("tickets.setup.noTranscript")}`];
  // A role mention only pulls staff into a private thread when it actually pings.
  const role = guild.roles.cache.get(config.staffRoleIds[0] ?? "");
  if (config.mode === "thread" && role && !role.mentionable && missingBotPermissions(guild, [PermissionFlagsBits.MentionEveryone]).length) {
    notes.unshift(`⚠️ ${i18n.__mf("tickets.setup.notMentionable", { role: `<@&${role.id}>` })}`);
  }
  notes.push(
    config.panelMessageId
      ? i18n.__mf("tickets.setup.panelLive", { command: mention("ticket", "reason") })
      : i18n.__mf("tickets.setup.next", { command: mention("ticket", "panel") })
  );
  const card = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents((t) => t.setContent(lines.join("\n")))
    .addTextDisplayComponents((t) => t.setContent(notes.join("\n")));
  return interaction.reply({ components: [card], flags: V2 | EPHEMERAL, allowedMentions: NO_MENTIONS });
}

// ------------------------------------------------------------------ panel

/** Edit the live panel after the reasons changed; a deleted panel is forgotten. */
async function refreshPanel(guild: Guild, config: ITicketConfig): Promise<void> {
  const channel = textChannelIn(guild, config.panelChannelId);
  if (!channel || !config.panelMessageId) return;
  const card = await publicCard(guild, () => renderPanel({ title: config.panelTitle, text: config.panelText, reasons: config.reasons }));
  await channel.messages.edit(config.panelMessageId, { components: [card], flags: V2, allowedMentions: NO_MENTIONS }).catch((error) => {
    if (error instanceof DiscordAPIError && error.code === 10008) {
      void TicketConfig.updateOne({ guildId: guild.id }, { $set: { panelMessageId: null } }).catch(() => undefined);
    } else console.warn(`[Tickets] Could not refresh the panel in ${guild.id}:`, (error as Error)?.message ?? error);
  });
}

export async function panelCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  if (!(await requireManager(interaction))) return;
  const guild = interaction.guild;
  const config = await configOf(guild.id);
  if (!config) return replyPrivately(interaction, `🎫 ${i18n.__mf("tickets.notSetUp", { command: mention("ticket", "setup") })}`);
  const channel = interaction.options.getChannel("channel", true) as GuildTextBasedChannel;
  if (config.mode === "thread" && channel.type !== ChannelType.GuildText) {
    return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.panelNeedsText")}`);
  }
  const required = config.mode === "thread" ? THREAD_PARENT_PERMISSIONS : [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];
  const missing = missingBotPermissions(guild, required, channel);
  if (missing.length) return replyPrivately(interaction, missingPermissionsMessage(missing));

  const title = interaction.options.getString("title")?.trim() || null;
  const text = interaction.options.getString("message")?.trim() || null;
  const card = await publicCard(guild, () => renderPanel({ title, text, reasons: config.reasons }));
  const message = await channel.send({ components: [card], flags: V2, allowedMentions: NO_MENTIONS }).catch((error) => {
    console.warn(`[Tickets] Could not post the panel in ${channel.id}:`, (error as Error)?.message ?? error);
    return null;
  });
  if (!message) return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.panelFailed")}`);

  // One panel per server: the old one goes (best effort).
  const old = textChannelIn(guild, config.panelChannelId);
  if (old && config.panelMessageId && config.panelMessageId !== message.id) await old.messages.delete(config.panelMessageId).catch(() => undefined);
  await TicketConfig.updateOne(
    { guildId: guild.id },
    { $set: { panelChannelId: channel.id, panelMessageId: message.id, panelTitle: title, panelText: text } }
  );
  return replyPrivately(interaction, `✅ ${i18n.__mf("tickets.panelPosted", { link: message.url })}`);
}

export async function reasonCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  if (!(await requireManager(interaction))) return;
  const config = await configOf(interaction.guildId);
  if (!config) return replyPrivately(interaction, `🎫 ${i18n.__mf("tickets.notSetUp", { command: mention("ticket", "setup") })}`);
  const action = interaction.options.getString("action", true);
  const label = interaction.options.getString("label", true);
  const result =
    action === "remove" ? removeReason(config.reasons, label) : addReason(config.reasons, label, interaction.options.getString("description"));
  if (!result.ok) return replyPrivately(interaction, `⚠️ ${i18n.__mf(`tickets.reasons.${result.error}`, { label: safeText(label, 80) })}`);
  await TicketConfig.updateOne({ guildId: interaction.guildId }, { $set: { reasons: result.reasons } });
  await refreshPanel(interaction.guild, { ...config, reasons: result.reasons });
  const list = result.reasons.length ? result.reasons.map((r) => `- ${safeText(r.label, 80)}`).join("\n") : i18n.__("tickets.reasons.noneLeft");
  const done = i18n.__mf(action === "remove" ? "tickets.reasons.removed" : "tickets.reasons.added", { label: safeText(label, 80) });
  return replyPrivately(interaction, `✅ ${done}\n${list}`);
}

// ------------------------------------------------------------------- open

/**
 * The member's open tickets, after forgetting those whose channel was
 * deleted (a deleted thread or channel sends no event to a bot that isn't
 * the primary, so the count is checked against Discord before refusing).
 */
async function stillOpen(client: Client, guildId: string, openerId: string): Promise<IServerTicket[]> {
  const open = await ServerTicket.find({ guildId, openerId, status: "open" }).lean();
  const alive: IServerTicket[] = [];
  for (const ticket of open) {
    const exists = client.channels.cache.has(ticket.channelId)
      ? true
      : await client.channels
          .fetch(ticket.channelId)
          .then(() => true)
          .catch((error) => !(error instanceof DiscordAPIError && error.code === UNKNOWN_CHANNEL));
    if (exists) alive.push(ticket);
    else await ServerTicket.updateOne({ _id: ticket._id }, { $set: { status: "deleted" } });
  }
  return alive;
}

async function createThread(parent: TextChannel, number: number, opener: User): Promise<ThreadChannel> {
  const thread = await parent.threads.create({
    name: ticketThreadName(number, opener.displayName ?? opener.username),
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    reason: `Ticket ${ticketNumber(number)} opened by ${opener.id}`
  });
  await thread.members.add(opener.id);
  return thread;
}

async function createChannel(guild: Guild, config: ITicketConfig, number: number, opener: User): Promise<TextChannel> {
  const category = config.categoryId ? guild.channels.cache.get(config.categoryId) : null;
  return guild.channels.create({
    name: ticketChannelName(number, opener.username),
    type: ChannelType.GuildText,
    parent: category?.type === ChannelType.GuildCategory ? category.id : null,
    reason: `Ticket ${ticketNumber(number)} opened by ${opener.id}`,
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: guild.client.user.id, allow: [...MEMBER_PERMISSIONS, PermissionFlagsBits.ManageChannels] },
      { id: opener.id, allow: MEMBER_PERMISSIONS },
      ...config.staffRoleIds.filter((id) => guild.roles.cache.has(id)).map((id) => ({ id, allow: MEMBER_PERMISSIONS }))
    ]
  });
}

/** Open a ticket for the member behind `interaction`: /ticket open, the panel button or its reasons menu. */
export async function openTicket(interaction: Cached, reasonLabel: string | null): Promise<unknown> {
  const guild = interaction.guild;
  const config = await configOf(guild.id);
  if (!config) return replyPrivately(interaction, `🎫 ${i18n.__mf("tickets.notSetUp", { command: mention("ticket", "setup") })}`);

  // What the bot needs, before anything is created or counted.
  let parent: TextChannel | null = null;
  if (config.mode === "thread") {
    const panel = textChannelIn(guild, config.panelChannelId);
    if (!panel || panel.type !== ChannelType.GuildText) {
      return replyPrivately(interaction, `🎫 ${i18n.__mf("tickets.noPanel", { command: mention("ticket", "panel") })}`);
    }
    parent = panel as TextChannel;
    const missing = missingBotPermissions(guild, THREAD_PARENT_PERMISSIONS, parent);
    if (missing.length) return replyPrivately(interaction, missingPermissionsMessage(missing));
  } else {
    const category = config.categoryId ? guild.channels.cache.get(config.categoryId) ?? null : null;
    const missing = missingBotPermissions(guild, CHANNEL_MODE_PERMISSIONS, category);
    if (missing.length) return replyPrivately(interaction, missingPermissionsMessage(missing));
  }

  await interaction.deferReply({ flags: EPHEMERAL });
  const opener = interaction.user;
  const open = await stillOpen(interaction.client, guild.id, opener.id);
  if (!canOpen(open.length, config.maxOpen)) {
    return interaction.editReply({ content: `📬 ${i18n.__mf("tickets.alreadyOpen", { channel: `<#${open[0].channelId}>`, count: config.maxOpen })}` });
  }

  const counted = await TicketConfig.findOneAndUpdate({ guildId: guild.id }, { $inc: { counter: 1 } }, { returnDocument: "after" }).lean();
  const number = counted?.counter ?? 1;
  let channel: TextChannel | ThreadChannel;
  try {
    channel = parent ? await createThread(parent, number, opener) : await createChannel(guild, config, number, opener);
  } catch (error) {
    console.warn(`[Tickets] Could not open ticket ${number} in ${guild.id}:`, (error as Error)?.message ?? error);
    return interaction.editReply({ content: `⚠️ ${i18n.__("tickets.openFailed")}` });
  }

  const opened = event(opener.id, "opened", reasonLabel);
  const created = await ServerTicket.create({
    guildId: guild.id,
    number,
    channelId: channel.id,
    parentId: channel.parentId,
    mode: config.mode,
    botId: interaction.client.user.id,
    openerId: opener.id,
    reasonLabel,
    openedAt: opened.at,
    events: [opened]
  });
  const ticket = created.toObject() as IServerTicket;

  // The role mention pulls staff into a private thread (when it may ping).
  const welcome = await publicCard(guild, () => renderWelcome(cardTicket(ticket), config.staffRoleIds));
  const message = await channel
    .send({ components: [welcome], flags: V2, allowedMentions: { users: [opener.id], roles: config.staffRoleIds } })
    .catch((error) => {
      console.warn(`[Tickets] Could not post the welcome card of ${ticket._id}:`, (error as Error)?.message ?? error);
      return null;
    });
  if (message) await ServerTicket.updateOne({ _id: ticket._id }, { $set: { welcomeMessageId: message.id } });
  await log(guild, config, ticket, opened);
  return interaction.editReply({ content: `🎫 ${i18n.__mf("tickets.opened", { channel: `<#${channel.id}>` })}` });
}

/** The panel's reasons menu: its value is a reason id. */
export async function openFromMenu(interaction: Cached, reasonId: string | undefined): Promise<unknown> {
  const config = await configOf(interaction.guildId);
  const reason = config?.reasons.find((r) => r.id === reasonId);
  return openTicket(interaction, reason?.label ?? null);
}

// ---------------------------------------------------------------- actions

/** The ticket this channel is; tells the member when it isn't one. */
export async function ticketHere(interaction: Cached): Promise<IServerTicket | null> {
  const ticket = await ServerTicket.findOne({ guildId: interaction.guildId, channelId: interaction.channelId, status: { $ne: "deleted" } }).lean();
  if (!ticket) await replyPrivately(interaction, `🎫 ${i18n.__mf("tickets.notATicket", { command: mention("ticket", "open") })}`);
  return ticket;
}

export async function ticketById(interaction: Cached, id: string): Promise<IServerTicket | null> {
  const ticket = Types.ObjectId.isValid(id)
    ? await ServerTicket.findOne({ _id: id, guildId: interaction.guildId, status: { $ne: "deleted" } }).lean()
    : null;
  if (!ticket) await replyPrivately(interaction, `⚠️ ${i18n.__("tickets.gone")}`);
  return ticket;
}

/**
 * Whether the member may `action` on the ticket (staff, or the opener for
 * close). Answers the refusal itself. Resolves with the config (null when the
 * server removed it) or false.
 */
async function authorize(interaction: Cached, ticket: IServerTicket, action: TicketAction): Promise<{ config: ITicketConfig | null } | false> {
  const config = await configOf(interaction.guildId);
  const ok = allowed(action, { isStaff: staffMember(interaction.member, config), isOpener: interaction.user.id === ticket.openerId });
  if (ok) return { config };
  await replyPrivately(interaction, `🔒 ${i18n.__(action === "close" ? "tickets.closeNotAllowed" : "tickets.staffOnly")}`);
  return false;
}

/** The bot's own permissions for an action on the ticket's channel; answers what's missing. */
async function botMay(interaction: Cached, channel: GuildBasedChannel, required: bigint[]): Promise<boolean> {
  const missing = missingBotPermissions(interaction.guild, required, channel);
  if (!missing.length) return true;
  await replyPrivately(interaction, missingPermissionsMessage(missing));
  return false;
}

const manageFor = (channel: GuildBasedChannel) => (channel.isThread() ? PermissionFlagsBits.ManageThreads : PermissionFlagsBits.ManageRoles);

/** The Close button: check first, then ask for an optional reason. */
export async function askCloseReason(interaction: ButtonInteraction<"cached">, id: string): Promise<unknown> {
  const ticket = await ticketById(interaction, id);
  if (!ticket) return;
  if (ticket.status !== "open") return replyPrivately(interaction, `🔒 ${i18n.__("tickets.alreadyClosed")}`);
  if (!(await authorize(interaction, ticket, "close"))) return;
  return interaction.showModal(closeModal(id));
}

export async function closeTicket(interaction: Cached, ticket: IServerTicket, rawReason: string | null): Promise<unknown> {
  if (ticket.status !== "open") return replyPrivately(interaction, `🔒 ${i18n.__("tickets.alreadyClosed")}`);
  const auth = await authorize(interaction, ticket, "close");
  if (!auth) return;
  const channel = await channelOf(interaction.client, ticket);
  if (!channel) return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.gone")}`);
  if (!(await botMay(interaction, channel, [manageFor(channel)]))) return;

  const reason = cleanCloseReason(rawReason);
  const closed = event(interaction.user.id, "closed", reason);
  const stored = await ServerTicket.updateOne(
    { _id: ticket._id, status: "open" },
    { $set: { status: "closed", closedBy: closed.by, closeReason: reason, closedAt: closed.at }, $push: { events: closed } }
  );
  if (!stored.modifiedCount) return replyPrivately(interaction, `🔒 ${i18n.__("tickets.alreadyClosed")}`);
  const after: IServerTicket = { ...ticket, status: "closed", closedBy: closed.by, closeReason: reason, closedAt: closed.at };

  // The closed card is the answer, posted before a thread locks.
  const card = await publicCard(interaction.guild, () => renderClosed(cardTicket(after)));
  await interaction.reply({ components: [card], flags: V2, allowedMentions: NO_MENTIONS }).catch(() => undefined);
  try {
    if (channel.isThread()) {
      await channel.setLocked(true);
      await channel.setArchived(true);
    } else if ("permissionOverwrites" in channel) {
      await channel.permissionOverwrites.edit(ticket.openerId, { SendMessages: false });
    }
  } catch (error) {
    console.warn(`[Tickets] Could not lock ticket ${ticket._id}:`, (error as Error)?.message ?? error);
  }
  await log(interaction.guild, auth.config, after, closed);
}

export async function reopenTicket(interaction: Cached, ticket: IServerTicket): Promise<unknown> {
  if (ticket.status !== "closed") return replyPrivately(interaction, `🔓 ${i18n.__("tickets.alreadyOpenState")}`);
  const auth = await authorize(interaction, ticket, "reopen");
  if (!auth) return;
  const channel = await channelOf(interaction.client, ticket);
  if (!channel) return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.gone")}`);
  if (!(await botMay(interaction, channel, [manageFor(channel)]))) return;

  const reopened = event(interaction.user.id, "reopened");
  const stored = await ServerTicket.updateOne(
    { _id: ticket._id, status: "closed" },
    { $set: { status: "open", closedBy: null, closeReason: null, closedAt: null }, $push: { events: reopened } }
  );
  if (!stored.modifiedCount) return replyPrivately(interaction, `🔓 ${i18n.__("tickets.alreadyOpenState")}`);
  // A thread opens before the answer lands in it.
  try {
    if (channel.isThread()) {
      await channel.setArchived(false);
      await channel.setLocked(false);
    } else if ("permissionOverwrites" in channel) {
      await channel.permissionOverwrites.edit(ticket.openerId, { SendMessages: true });
    }
  } catch (error) {
    console.warn(`[Tickets] Could not unlock ticket ${ticket._id}:`, (error as Error)?.message ?? error);
  }
  const note = await publicCard(interaction.guild, () => renderNote(`🔓 ${i18n.__mf("tickets.reopened", { user: `<@${interaction.user.id}>` })}`));
  await interaction.reply({ components: [note], flags: V2, allowedMentions: NO_MENTIONS }).catch(() => undefined);
  await log(interaction.guild, auth.config, { ...ticket, status: "open" }, reopened);
}

export async function claimTicket(interaction: Cached, ticket: IServerTicket): Promise<unknown> {
  if (ticket.status !== "open") return replyPrivately(interaction, `🔒 ${i18n.__("tickets.alreadyClosed")}`);
  if (ticket.claimedBy) return replyPrivately(interaction, `🙋 ${i18n.__mf("tickets.alreadyClaimed", { user: `<@${ticket.claimedBy}>` })}`);
  const auth = await authorize(interaction, ticket, "claim");
  if (!auth) return;
  const claimed = event(interaction.user.id, "claimed");
  const stored = await ServerTicket.updateOne(
    { _id: ticket._id, status: "open", claimedBy: null },
    { $set: { claimedBy: claimed.by }, $push: { events: claimed } }
  );
  if (!stored.modifiedCount) return replyPrivately(interaction, `🙋 ${i18n.__("tickets.claimRace")}`);
  const after: IServerTicket = { ...ticket, claimedBy: claimed.by };

  const channel = await channelOf(interaction.client, ticket);
  if (channel?.isTextBased() && ticket.welcomeMessageId) {
    const card = await publicCard(interaction.guild, () => renderWelcome(cardTicket(after), auth.config?.staffRoleIds ?? []));
    await channel.messages.edit(ticket.welcomeMessageId, { components: [card], flags: V2, allowedMentions: NO_MENTIONS }).catch(() => undefined);
  }
  const note = await publicCard(interaction.guild, () => renderNote(`🙋 ${i18n.__mf("tickets.claimed", { user: `<@${claimed.by}>` })}`));
  await interaction.reply({ components: [note], flags: V2, allowedMentions: NO_MENTIONS }).catch(() => undefined);
  await log(interaction.guild, auth.config, after, claimed);
}

export async function deleteTicket(interaction: Cached, ticket: IServerTicket): Promise<unknown> {
  const auth = await authorize(interaction, ticket, "delete");
  if (!auth) return;
  const channel = await channelOf(interaction.client, ticket);
  const permission = ticket.mode === "thread" ? PermissionFlagsBits.ManageThreads : PermissionFlagsBits.ManageChannels;
  if (channel && !(await botMay(interaction, channel, [permission]))) return;

  const deleted = event(interaction.user.id, "deleted");
  await ServerTicket.updateOne({ _id: ticket._id }, { $set: { status: "deleted" }, $push: { events: deleted } });
  await replyPrivately(interaction, `🗑️ ${i18n.__mf("tickets.deleting", { number: ticketNumber(ticket.number) })}`);
  if (channel) {
    await channel.delete(`Ticket ${ticketNumber(ticket.number)} deleted by ${interaction.user.id}`).catch((error: unknown) => {
      console.warn(`[Tickets] Could not delete ticket ${ticket._id}:`, (error as Error)?.message ?? error);
    });
  }
  await log(interaction.guild, auth.config, ticket, deleted);
}

export async function addMember(interaction: ChatInputCommandInteraction<"cached">, ticket: IServerTicket, remove: boolean): Promise<unknown> {
  const auth = await authorize(interaction, ticket, remove ? "remove" : "add");
  if (!auth) return;
  const user = interaction.options.getUser("member", true);
  if (user.bot) return replyPrivately(interaction, `🤖 ${i18n.__("tickets.member.bot")}`);
  if (remove && user.id === ticket.openerId) return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.member.opener")}`);
  const channel = await channelOf(interaction.client, ticket);
  if (!channel) return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.gone")}`);
  if (!(await botMay(interaction, channel, [manageFor(channel)]))) return;

  try {
    if (channel.isThread()) {
      if (remove) await channel.members.remove(user.id);
      else await channel.members.add(user.id);
    } else if ("permissionOverwrites" in channel) {
      if (remove) await channel.permissionOverwrites.delete(user.id);
      else await channel.permissionOverwrites.edit(user.id, TICKET_MEMBER_ALLOW);
    }
  } catch (error) {
    console.warn(`[Tickets] Could not ${remove ? "remove" : "add"} ${user.id} in ${ticket._id}:`, (error as Error)?.message ?? error);
    return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.member.failed")}`);
  }
  const entry = event(interaction.user.id, remove ? "removed" : "added", `<@${user.id}>`);
  await ServerTicket.updateOne({ _id: ticket._id }, { $push: { events: entry } });
  const text = i18n.__mf(remove ? "tickets.member.removed" : "tickets.member.added", { user: `<@${user.id}>`, by: `<@${interaction.user.id}>` });
  const note = await publicCard(interaction.guild, () => renderNote(`${remove ? "➖" : "➕"} ${text}`));
  // An added member is pinged so the ticket shows up for them.
  await interaction.reply({ components: [note], flags: V2, allowedMentions: { users: remove ? [] : [user.id] } }).catch(() => undefined);
  await log(interaction.guild, auth.config, ticket, entry);
}

/** Renames per ticket channel in the last 10 minutes (Discord allows two; a third would hang for minutes). */
const renames = new Map<string, number[]>();

export async function renameTicket(interaction: ChatInputCommandInteraction<"cached">, ticket: IServerTicket): Promise<unknown> {
  const auth = await authorize(interaction, ticket, "rename");
  if (!auth) return;
  const name = cleanRename(interaction.options.getString("name", true), ticket.mode);
  if (!name) return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.rename.invalid")}`);
  const now = Date.now();
  const wait = renameWait(renames.get(ticket.channelId) ?? [], now);
  if (wait > 0) {
    return replyPrivately(interaction, `⏳ ${i18n.__mf("tickets.rename.wait", { time: `<t:${Math.ceil((now + wait) / 1000)}:R>` })}`);
  }
  const channel = await channelOf(interaction.client, ticket);
  if (!channel) return replyPrivately(interaction, `⚠️ ${i18n.__("tickets.gone")}`);
  const permission = channel.isThread() ? PermissionFlagsBits.ManageThreads : PermissionFlagsBits.ManageChannels;
  if (!(await botMay(interaction, channel, [permission]))) return;

  renames.set(ticket.channelId, [...recentRenames(renames.get(ticket.channelId) ?? [], now), now]);
  await interaction.deferReply({ flags: EPHEMERAL });
  try {
    await channel.setName(name, `Renamed by ${interaction.user.id}`);
  } catch (error) {
    console.warn(`[Tickets] Could not rename ${ticket._id}:`, (error as Error)?.message ?? error);
    return interaction.editReply({ content: `⚠️ ${i18n.__("tickets.rename.failed")}` });
  }
  const entry = event(interaction.user.id, "renamed", name);
  await ServerTicket.updateOne({ _id: ticket._id }, { $push: { events: entry } });
  await log(interaction.guild, auth.config, ticket, entry);
  return interaction.editReply({ content: `✏️ ${i18n.__mf("tickets.rename.done", { name: safeText(name, 100) })}` });
}

// ---------------------------------------------------------- autocomplete

/** /ticket open reason and /ticket reason label: the server's reasons. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  if (!interaction.guildId) return interaction.respond([]);
  const config = await configOf(interaction.guildId);
  const typed = interaction.options.getFocused().toLowerCase();
  const choices = (config?.reasons ?? [])
    .filter((r) => !typed || r.label.toLowerCase().includes(typed))
    .slice(0, 25)
    .map((r) => ({ name: truncate(r.label, 100), value: r.label }));
  return interaction.respond(choices);
}

// --------------------------------------------------------------- listener

/** A ticket's thread or channel was deleted by hand: the record says so (keeps max-open counts right). */
export async function forgetChannel(channelId: string): Promise<void> {
  await ServerTicket.updateMany({ channelId, status: { $ne: "deleted" } }, { $set: { status: "deleted" } });
}
