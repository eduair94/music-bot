import {
  ButtonBuilder,
  ButtonStyle,
  CategoryChannel,
  ChannelType,
  Client,
  ContainerBuilder,
  Guild,
  GuildMember,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  VoiceChannel,
  VoiceState,
  type PermissionResolvable
} from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { missingBotPermissions, missingPermissionsMessage } from "../../../utils/checkPermissions";
import { safeText } from "../../../utils/format";
import { localeForGuild } from "../../../utils/guildLocale";
import { BotLocale, i18n, runWithLocale } from "../../../utils/i18n";
import { isModuleDisabled } from "../../../utils/serverRules";
import { TtlCache } from "../../../utils/ttlCache";
import { Room, RoomConfig, type IRoom, type IRoomConfig } from "../models/Room";
import {
  changedEntries,
  claimRefusal,
  clampLimit,
  creationWait,
  desiredOverwrites,
  isEmpty,
  mergeOverwrites,
  moveBetween,
  recentRenames,
  renameWait,
  renderRoomName,
  staleMemberIds,
  transferRefusal,
  type ManagedPermission,
  type RoomAccess,
  type Setting
} from "./roomLogic";

/**
 * Temporary voice rooms ("Join to create"): joining the server's hub channel
 * makes the member a voice room of their own and moves them in; it is
 * deleted when the last person leaves. The owner runs it with /room or the
 * buttons in its chat: name, limit, lock, hide, permit, kick, transfer; a
 * member takes over (claim) a room its owner left.
 *
 * The hub listener and the cleanup run on the primary only (every Bypass in
 * a server gets the same voice events). Rooms are tracked in Mongo, so a
 * restart deletes those that emptied while the bot was away.
 */

export const ACCENT = 0x5865f2;
const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_MENTIONS = { parse: [] as never[] };
/** The backstop sweep: rooms whose last member left while an event was missed. */
const SWEEP_MS = 5 * 60_000;
/** A room this young may still be waiting for its owner to be moved in: the sweep leaves it alone. */
const SWEEP_GRACE_MS = 30_000;
/** A server whose permissions block rooms is logged at most this often. */
const WARN_EVERY_MS = 60 * 60_000;
const CONFIG_TTL_MS = 60_000;

/** What the bot needs where rooms are made: create them, set their overwrites, move members in. */
export const ROOM_PERMISSIONS: PermissionResolvable[] = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.MoveMembers
];
/** What changing a room's access needs on the room itself. */
const ACCESS_PERMISSIONS: PermissionResolvable[] = [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles];

const FLAG_BITS: Record<ManagedPermission, bigint> = {
  ViewChannel: PermissionFlagsBits.ViewChannel,
  Connect: PermissionFlagsBits.Connect,
  ManageChannels: PermissionFlagsBits.ManageChannels,
  MoveMembers: PermissionFlagsBits.MoveMembers
};

const configs = new TtlCache<IRoomConfig | null>(CONFIG_TTL_MS, 5_000);
/** Room channel ids this process tracks (the primary: it makes and deletes them). */
const tracked = new Set<string>();
/** guild:user → when the hub last made them a room. */
const lastCreated = new Map<string, number>();
/** channel → its recent renames (Discord: 2 per 10 minutes). */
const renames = new Map<string, number[]>();
const warnedAt = new Map<string, number>();

function configOf(guildId: string): Promise<IRoomConfig | null> {
  return configs.remember(guildId, async () => (await RoomConfig.findOne({ guildId }).lean()) ?? null);
}

// ------------------------------------------------------------- access

/** What the category sets for @everyone on one permission: restored when a room is unlocked or shown. */
function categorySetting(category: CategoryChannel | null | undefined, everyoneId: string, flag: bigint): Setting {
  const overwrite = category?.permissionOverwrites.cache.get(everyoneId);
  if (overwrite?.deny.has(flag)) return false;
  if (overwrite?.allow.has(flag)) return true;
  return null;
}

function accessOf(room: Pick<IRoom, "ownerId" | "botId" | "locked" | "hidden" | "permitted" | "blocked">, guild: Guild, category: CategoryChannel | null | undefined): RoomAccess {
  return {
    everyoneId: guild.id,
    botId: room.botId,
    ownerId: room.ownerId,
    locked: room.locked,
    hidden: room.hidden,
    permitted: room.permitted,
    blocked: room.blocked,
    base: {
      view: categorySetting(category, guild.id, PermissionFlagsBits.ViewChannel),
      connect: categorySetting(category, guild.id, PermissionFlagsBits.Connect)
    }
  };
}

const overwriteType = (type: "role" | "member") => (type === "role" ? OverwriteType.Role : OverwriteType.Member);

export interface RoomContext {
  guild: Guild;
  channel: VoiceChannel;
  room: IRoom;
}

type AccessChange = Partial<Pick<IRoom, "ownerId" | "locked" | "hidden" | "permitted" | "blocked">>;

/**
 * Change who owns or may enter a room: the channel's overwrites first (only
 * the ones that change), then the record. Returns the refusal to show, or
 * null when it worked.
 */
async function changeAccess(ctx: RoomContext, change: AccessChange): Promise<string | null> {
  const missing = missingBotPermissions(ctx.guild, ACCESS_PERMISSIONS, ctx.channel);
  if (missing.length) return missingPermissionsMessage(missing);
  const next = { ...ctx.room, ...change };
  const before = accessOf(ctx.room, ctx.guild, ctx.channel.parent);
  const after = accessOf(next, ctx.guild, ctx.channel.parent);
  try {
    for (const entry of changedEntries(before, after)) {
      await ctx.channel.permissionOverwrites.edit(entry.id, entry.options, { type: overwriteType(entry.type), reason: "Bypass temporary room" });
    }
    for (const id of staleMemberIds(before, after)) await ctx.channel.permissionOverwrites.delete(id, "Bypass temporary room");
  } catch (error) {
    console.warn(`[Rooms] Could not update ${ctx.channel.id}:`, (error as Error)?.message ?? error);
    return `⚠️ ${i18n.__("rooms.updateFailed")}`;
  }
  await Room.updateOne({ channelId: ctx.channel.id }, { $set: change });
  Object.assign(ctx.room, change);
  return null;
}

// ------------------------------------------------------------ lookups

function voiceChannelOf(guild: Guild, userId: string): string | null {
  return guild.voiceStates.cache.get(userId)?.channelId ?? null;
}

/** The tracked room behind `channelId`, or the refusal to show. */
export async function roomById(guild: Guild, channelId: string): Promise<RoomContext | string> {
  const channel = guild.channels.cache.get(channelId);
  const room = channel ? await Room.findOne({ guildId: guild.id, channelId }).lean() : null;
  if (!room || !channel || channel.type !== ChannelType.GuildVoice) return `ℹ️ ${i18n.__("rooms.notARoom")}`;
  return { guild, channel, room };
}

/** The room the member is in now. */
export async function roomOfMember(guild: Guild, userId: string): Promise<RoomContext | string> {
  const channelId = voiceChannelOf(guild, userId);
  if (!channelId) return `🔊 ${i18n.__("rooms.notInVoice")}`;
  return roomById(guild, channelId);
}

function ownerRefusal(ctx: RoomContext, userId: string): string | null {
  return ctx.room.ownerId === userId ? null : `🔒 ${i18n.__mf("rooms.ownerOnly", { owner: `<@${ctx.room.ownerId}>` })}`;
}

// ------------------------------------------------------------ actions

export type FlagAction = "lock" | "unlock" | "hide" | "unhide";

const FLAG_CHANGE: Record<FlagAction, AccessChange> = {
  lock: { locked: true },
  unlock: { locked: false },
  hide: { hidden: true },
  unhide: { hidden: false }
};

const FLAG_DONE: Record<FlagAction, () => string> = {
  lock: () => `🔒 ${i18n.__("rooms.locked")}`,
  unlock: () => `🔓 ${i18n.__("rooms.unlocked")}`,
  hide: () => `🙈 ${i18n.__("rooms.hidden")}`,
  unhide: () => `👀 ${i18n.__("rooms.shown")}`
};

/** Lock, unlock, hide or show: owner only. The answer to send privately. */
export async function setFlag(ctx: RoomContext, userId: string, action: FlagAction): Promise<string> {
  const refused = ownerRefusal(ctx, userId);
  if (refused) return refused;
  return (await changeAccess(ctx, FLAG_CHANGE[action])) ?? FLAG_DONE[action]();
}

/** Take over a room its owner left. */
export async function claim(ctx: RoomContext, userId: string): Promise<string> {
  const refusal = claimRefusal({
    claimantId: userId,
    ownerId: ctx.room.ownerId,
    claimantInRoom: voiceChannelOf(ctx.guild, userId) === ctx.channel.id,
    ownerInRoom: voiceChannelOf(ctx.guild, ctx.room.ownerId) === ctx.channel.id
  });
  if (refusal === "alreadyOwner") return `👑 ${i18n.__("rooms.claim.alreadyOwner")}`;
  if (refusal === "notInRoom") return `🔊 ${i18n.__("rooms.claim.notInRoom")}`;
  if (refusal === "ownerPresent") return `🔒 ${i18n.__mf("rooms.claim.ownerPresent", { owner: `<@${ctx.room.ownerId}>` })}`;
  return (await changeAccess(ctx, { ownerId: userId })) ?? `👑 ${i18n.__("rooms.claim.done")}`;
}

export async function transfer(ctx: RoomContext, userId: string, target: GuildMember): Promise<string> {
  const refused = ownerRefusal(ctx, userId);
  if (refused) return refused;
  const refusal = transferRefusal({
    ownerId: ctx.room.ownerId,
    newOwnerId: target.id,
    newOwnerIsBot: target.user.bot,
    newOwnerInRoom: voiceChannelOf(ctx.guild, target.id) === ctx.channel.id
  });
  if (refusal) return `ℹ️ ${i18n.__mf(`rooms.transfer.${refusal}`, { user: `<@${target.id}>` })}`;
  const { add: permitted } = moveBetween(ctx.room.permitted, [], userId);
  return (await changeAccess(ctx, { ownerId: target.id, permitted })) ?? `👑 ${i18n.__mf("rooms.transfer.done", { user: `<@${target.id}>` })}`;
}

export async function permit(ctx: RoomContext, userId: string, target: GuildMember): Promise<string> {
  const refused = ownerRefusal(ctx, userId);
  if (refused) return refused;
  if (target.id === ctx.room.ownerId) return `ℹ️ ${i18n.__("rooms.permit.self")}`;
  const { add: permitted, remove: blocked } = moveBetween(ctx.room.permitted, ctx.room.blocked, target.id);
  return (await changeAccess(ctx, { permitted, blocked })) ?? `✅ ${i18n.__mf("rooms.permit.done", { user: `<@${target.id}>` })}`;
}

export async function kick(ctx: RoomContext, userId: string, target: GuildMember): Promise<string> {
  const refused = ownerRefusal(ctx, userId);
  if (refused) return refused;
  if (target.id === ctx.room.ownerId) return `ℹ️ ${i18n.__("rooms.kick.self")}`;
  if (target.id === ctx.room.botId || target.id === ctx.guild.members.me?.id) return `ℹ️ ${i18n.__("rooms.kick.me")}`;
  const inRoom = voiceChannelOf(ctx.guild, target.id) === ctx.channel.id;
  if (inRoom) {
    const missing = missingBotPermissions(ctx.guild, [PermissionFlagsBits.MoveMembers], ctx.channel);
    if (missing.length) return missingPermissionsMessage(missing);
  }
  const { add: blocked, remove: permitted } = moveBetween(ctx.room.blocked, ctx.room.permitted, target.id);
  const failed = await changeAccess(ctx, { permitted, blocked });
  if (failed) return failed;
  if (inRoom) await ctx.guild.voiceStates.cache.get(target.id)?.disconnect("Kicked from a Bypass temporary room").catch(() => undefined);
  return `👢 ${i18n.__mf("rooms.kick.done", { user: `<@${target.id}>` })}`;
}

export async function rename(ctx: RoomContext, member: GuildMember, input: string): Promise<string> {
  const refused = ownerRefusal(ctx, member.id);
  if (refused) return refused;
  const name = renderRoomName(input, { user: member.displayName });
  if (!name) return `✏️ ${i18n.__("rooms.name.empty")}`;
  const now = Date.now();
  const wait = renameWait(renames.get(ctx.channel.id) ?? [], now);
  if (wait > 0) return `⏳ ${i18n.__mf("rooms.name.wait", { time: `<t:${Math.ceil((now + wait) / 1000)}:R>` })}`;
  const missing = missingBotPermissions(ctx.guild, [PermissionFlagsBits.ManageChannels], ctx.channel);
  if (missing.length) return missingPermissionsMessage(missing);
  renames.set(ctx.channel.id, [...recentRenames(renames.get(ctx.channel.id) ?? [], now), now]);
  try {
    await ctx.channel.setName(name, "Bypass temporary room");
  } catch (error) {
    console.warn(`[Rooms] Could not rename ${ctx.channel.id}:`, (error as Error)?.message ?? error);
    return `⚠️ ${i18n.__("rooms.updateFailed")}`;
  }
  return `✏️ ${i18n.__mf("rooms.name.done", { name: `**${safeText(name, 100)}**` })}`;
}

export async function setLimit(ctx: RoomContext, userId: string, input: number): Promise<string> {
  const refused = ownerRefusal(ctx, userId);
  if (refused) return refused;
  const missing = missingBotPermissions(ctx.guild, [PermissionFlagsBits.ManageChannels], ctx.channel);
  if (missing.length) return missingPermissionsMessage(missing);
  const limit = clampLimit(input);
  try {
    await ctx.channel.setUserLimit(limit, "Bypass temporary room");
  } catch (error) {
    console.warn(`[Rooms] Could not set the limit of ${ctx.channel.id}:`, (error as Error)?.message ?? error);
    return `⚠️ ${i18n.__("rooms.updateFailed")}`;
  }
  return `👥 ${limit ? i18n.__mf("rooms.limit.done", { limit }) : i18n.__("rooms.limit.none")}`;
}

// -------------------------------------------------------------- setup

export interface SetupOptions {
  hub: VoiceChannel;
  category: CategoryChannel | null;
  nameTemplate: string | null;
  userLimit: number;
}

/** Turn "Join to create" on (or change it). The answer card, or a refusal line. */
export async function saveSetup(guild: Guild, options: SetupOptions): Promise<ContainerBuilder | string> {
  const where = options.category ?? options.hub.parent;
  const missing = [
    ...new Set([
      ...missingBotPermissions(guild, ROOM_PERMISSIONS, where ?? null),
      ...missingBotPermissions(guild, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.MoveMembers], options.hub)
    ])
  ];
  if (missing.length) return missingPermissionsMessage(missing);
  const template = options.nameTemplate?.trim() || null;
  if (template && !renderRoomName(template, { user: "x" })) return `✏️ ${i18n.__("rooms.name.empty")}`;
  const config: IRoomConfig = {
    guildId: guild.id,
    hubChannelId: options.hub.id,
    categoryId: options.category?.id ?? null,
    nameTemplate: template,
    userLimit: clampLimit(options.userLimit),
    enabled: true
  };
  await RoomConfig.updateOne({ guildId: guild.id }, { $set: config }, { upsert: true });
  configs.set(guild.id, config);
  const lines = [
    `### 🔊 ${i18n.__("rooms.setup.title")}`,
    i18n.__mf("rooms.setup.hub", { hub: `<#${options.hub.id}>` }),
    `- ${i18n.__mf("rooms.setup.category", { category: where ? `<#${where.id}>` : i18n.__("rooms.setup.noCategory") })}`,
    `- ${i18n.__mf("rooms.setup.name", { template: `\`${safeText(template ?? i18n.__("rooms.defaultName"), 100)}\`` })}`,
    `- ${config.userLimit ? i18n.__mf("rooms.setup.limit", { limit: config.userLimit }) : i18n.__("rooms.setup.noLimit")}`,
    `-# ${i18n.__mf("rooms.setup.footer", { command: mention("room", "lock") })}`
  ];
  return new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
}

/** Turn "Join to create" off; rooms open now stay until they empty. */
export async function disableSetup(guildId: string): Promise<string> {
  const updated = await RoomConfig.findOneAndUpdate({ guildId }, { $set: { enabled: false } }, { returnDocument: "after" }).lean();
  configs.set(guildId, updated ?? null);
  return updated ? `🔇 ${i18n.__("rooms.disabled")}` : `ℹ️ ${i18n.__mf("rooms.notSetUp", { command: mention("room", "setup") })}`;
}

// --------------------------------------------------------------- card

function controlButtons(channelId: string): ButtonBuilder[] {
  const button = (action: string, emoji: string, label: string) =>
    new ButtonBuilder().setCustomId(`rooms:${action}:${channelId}`).setEmoji(emoji).setLabel(i18n.__(label)).setStyle(ButtonStyle.Secondary);
  return [
    button("lock", "🔒", "rooms.card.lock"),
    button("unlock", "🔓", "rooms.card.unlock"),
    button("hide", "🙈", "rooms.card.hide"),
    button("unhide", "👀", "rooms.card.show"),
    button("claim", "👑", "rooms.card.claim")
  ];
}

/** The card in a new room's chat: whose room it is and how to run it. */
export function renderControlCard(channelId: string, ownerId: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((t) =>
      t.setContent(
        [
          `### 🔊 ${i18n.__mf("rooms.card.title", { user: `<@${ownerId}>` })}`,
          i18n.__mf("rooms.card.help", { command: mention("room", "name") }),
          `-# ${i18n.__("rooms.card.footer")}`
        ].join("\n")
      )
    )
    .addActionRowComponents((row) => row.setComponents(controlButtons(channelId)));
}

async function postControlCard(channel: VoiceChannel, ownerId: string, locale: BotLocale): Promise<void> {
  if (missingBotPermissions(channel.guild, [PermissionFlagsBits.SendMessages], channel).length) return;
  const card = runWithLocale(locale, () => renderControlCard(channel.id, ownerId));
  await channel.send({ components: [card], flags: V2, allowedMentions: { users: [ownerId] } }).catch(() => undefined);
}

// ----------------------------------------------------------- lifecycle

function warnOnce(guild: Guild, missing: string[]): void {
  const now = Date.now();
  if (now - (warnedAt.get(guild.id) ?? 0) < WARN_EVERY_MS) return;
  warnedAt.set(guild.id, now);
  console.warn(`[Rooms] Can't make rooms in ${guild.id}: missing ${missing.join(", ")}`);
}

/** Delete a room's channel and record; a channel that won't delete (permissions) keeps its record for the next sweep. */
async function deleteRoom(channelId: string, channel: VoiceChannel | null): Promise<void> {
  if (channel) {
    const gone = await channel
      .delete("Bypass temporary room: empty")
      .then(() => true)
      .catch((error: { code?: number; message?: string }) => {
        if (error?.code === 10003) return true; // already deleted
        console.warn(`[Rooms] Could not delete ${channelId}:`, error?.message ?? error);
        return false;
      });
    if (!gone) return;
  }
  tracked.delete(channelId);
  renames.delete(channelId);
  await Room.deleteOne({ channelId });
}

const humans = (channel: VoiceChannel) => channel.members.map((m) => ({ bot: m.user.bot }));

/** A member joined the hub: move them to their room, or make them one. */
async function onHubJoin(member: GuildMember, hub: VoiceChannel, config: IRoomConfig): Promise<void> {
  const guild = member.guild;
  const key = `${guild.id}:${member.id}`;
  const now = Date.now();
  if (creationWait(lastCreated.get(key), now) > 0) return;
  lastCreated.set(key, now);
  for (const [k, at] of lastCreated) if (creationWait(at, now) === 0) lastCreated.delete(k);

  const existing = await Room.findOne({ guildId: guild.id, ownerId: member.id }).lean();
  if (existing) {
    const live = guild.channels.cache.get(existing.channelId);
    if (live?.type === ChannelType.GuildVoice) {
      await member.voice.setChannel(live).catch(() => undefined);
      return;
    }
    await deleteRoom(existing.channelId, null);
  }

  const configured = config.categoryId ? guild.channels.cache.get(config.categoryId) : null;
  const category = configured?.type === ChannelType.GuildCategory ? configured : hub.parent;
  const missing = missingBotPermissions(guild, ROOM_PERMISSIONS, category ?? null);
  if (missing.length) return warnOnce(guild, missing);

  const locale = await localeForGuild(guild);
  const name = runWithLocale(locale, () =>
    renderRoomName(config.nameTemplate ?? i18n.__("rooms.defaultName"), { user: member.displayName }, i18n.__("rooms.fallbackName"))
  );
  const room = { ownerId: member.id, botId: guild.client.user.id, locked: false, hidden: false, permitted: [], blocked: [] };
  const inherited = category ? [...category.permissionOverwrites.cache.values()] : [];
  const overwrites = mergeOverwrites(
    inherited.map((o) => ({ id: o.id, type: o.type === OverwriteType.Role ? ("role" as const) : ("member" as const), allow: o.allow.bitfield, deny: o.deny.bitfield })),
    desiredOverwrites(accessOf(room, guild, category)),
    FLAG_BITS
  );
  const channel = await guild.channels
    .create({
      name,
      type: ChannelType.GuildVoice,
      parent: category?.id ?? null,
      userLimit: clampLimit(config.userLimit),
      permissionOverwrites: overwrites.map((o) => ({ id: o.id, type: overwriteType(o.type), allow: o.allow, deny: o.deny })),
      reason: "Bypass temporary room"
    })
    .catch((error) => {
      console.warn(`[Rooms] Could not create a room in ${guild.id}:`, (error as Error)?.message ?? error);
      return null;
    });
  if (!channel) return;
  await Room.create({ guildId: guild.id, channelId: channel.id, ...room });
  tracked.add(channel.id);
  const moved = await member.voice
    .setChannel(channel, "Bypass temporary room")
    .then(() => true)
    .catch(() => false);
  // They left the hub while the room was being made: nobody to give it to.
  if (!moved) return deleteRoom(channel.id, channel);
  void postControlCard(channel, member.id, locale);
}

async function onVoiceState(oldState: VoiceState, newState: VoiceState): Promise<void> {
  if (oldState.channelId === newState.channelId) return;
  const left = oldState.channel;
  if (left && tracked.has(left.id) && left.type === ChannelType.GuildVoice && isEmpty(humans(left))) {
    await deleteRoom(left.id, left);
  }

  const joined = newState.channel;
  const member = newState.member;
  if (!joined || !member || member.user.bot || joined.type !== ChannelType.GuildVoice) return;
  const config = await configOf(newState.guild.id);
  if (!config?.enabled || config.hubChannelId !== joined.id) return;
  if (await isModuleDisabled(newState.guild.id, "rooms")) return;
  await onHubJoin(member, joined, config);
}

/**
 * The rooms this process's servers still have: records of deleted channels
 * go, rooms nobody is in are deleted. On start (rooms that emptied while the
 * bot was down) and every few minutes (a missed leave event).
 */
async function sweep(client: Client<true>): Promise<void> {
  const guildIds = [...client.guilds.cache.filter((g) => g.available).keys()];
  if (!guildIds.length) return;
  const rooms = await Room.find({ guildId: { $in: guildIds } }, { guildId: 1, channelId: 1, createdAt: 1 }).lean();
  const settled = Date.now() - SWEEP_GRACE_MS;
  for (const room of rooms) {
    const channel = client.guilds.cache.get(room.guildId)?.channels.cache.get(room.channelId);
    if (!channel || channel.type !== ChannelType.GuildVoice) {
      await deleteRoom(room.channelId, null);
      continue;
    }
    tracked.add(room.channelId);
    if (isEmpty(humans(channel)) && room.createdAt.getTime() < settled) await deleteRoom(room.channelId, channel);
  }
}

/** The primary's side: the hub listener, the cleanup now and every few minutes. */
export function startRooms(client: Client<true>): void {
  client.on("voiceStateUpdate", (oldState, newState) => {
    void onVoiceState(oldState, newState).catch((error) => console.error("[Rooms] Voice update failed:", error));
  });
  const run = () => void sweep(client).catch((error) => console.error("[Rooms] Sweep failed:", error));
  run();
  setInterval(run, SWEEP_MS).unref();
}

/** For /room's private answers that are cards. */
export function privateCard(card: ContainerBuilder) {
  return { components: [card], flags: V2 | EPHEMERAL, allowedMentions: NO_MENTIONS } as const;
}
