import {
  ChatInputCommandInteraction,
  Client,
  ContainerBuilder,
  Events,
  Guild,
  Invite,
  MessageFlags,
  PermissionFlagsBits,
  SeparatorSpacingSize
} from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import type { LeaderboardRow } from "../../../structs/leaderboards";
import { missingBotPermissions, missingPermissionsMessage } from "../../../utils/checkPermissions";
import { i18n } from "../../../utils/i18n";
import { replyPrivately } from "../../../utils/safeReply";
import { isModuleDisabled } from "../../../utils/serverRules";
import { InviteCount } from "../models/InviteCount";
import { InviteTracking, type IInviteTracking, type IStoredInvite } from "../models/InviteTracking";
import { diffInviteUses, usedUpOnDelete, type InviteState } from "./inviteLogic";

/**
 * Invite tracking. The bot has no member-join events (that needs the
 * privileged Server Members intent), so it credits invite USES: every
 * 10 minutes it lists each tracking server's invites (Manage Server) and
 * credits the uses each code gained to whoever made it
 * (services/inviteLogic.ts). The GuildInvites intent keeps the snapshot
 * current between lists: new codes join it, and a limited code Discord
 * deletes on its last use is credited. Runs on the primary only.
 */

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_MENTIONS = { parse: [] as never[] };
const MODULE = "invites";
export const ACCENT = 0x5865f2;
const SWEEP_MS = 10 * 60_000;
/** Servers are listed one after another, this far apart, so a big fleet never bursts the API. */
const GUILD_GAP_MS = 1_500;
const TOP_LIMIT = 10;
const CODES_SHOWN = 10;

const time = (date: Date | null) => (date ? date.getTime() : null);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function stateOf(invite: Invite): InviteState {
  return {
    code: invite.code,
    inviterId: invite.inviterId ?? null,
    uses: invite.uses ?? 0,
    maxUses: invite.maxUses ?? 0,
    expiresAt: invite.expiresTimestamp ?? null,
    createdAt: invite.createdTimestamp ?? null
  };
}

function fromStored(stored: IStoredInvite): InviteState {
  return { ...stored, inviterId: stored.inviterId ?? null, expiresAt: time(stored.expiresAt), createdAt: time(stored.createdAt) };
}

function toStored(state: InviteState): IStoredInvite {
  return {
    ...state,
    expiresAt: state.expiresAt === null ? null : new Date(state.expiresAt),
    createdAt: state.createdAt === null ? null : new Date(state.createdAt)
  };
}

async function creditGains(guildId: string, gains: Map<string, number>): Promise<void> {
  if (!gains.size) return;
  await InviteCount.bulkWrite(
    [...gains].map(([userId, uses]) => ({
      updateOne: { filter: { guildId, userId }, update: { $inc: { uses } }, upsert: true }
    })),
    { ordered: false }
  );
}

// ---------------------------------------------------------------- snapshots

/** Servers whose missing Manage Server was logged already (logged once, until it comes back). */
const warned = new Set<string>();

/**
 * List the server's invites, store them as the new snapshot and credit the
 * uses gained. The snapshot is replaced only if nobody else replaced it
 * meanwhile, so a use is never credited twice.
 */
async function refresh(guild: Guild): Promise<void> {
  if (missingBotPermissions(guild, [PermissionFlagsBits.ManageGuild]).length) {
    if (!warned.has(guild.id)) console.warn(`[Invites] No Manage Server in ${guild.id}: can't list invites`);
    warned.add(guild.id);
    return;
  }
  warned.delete(guild.id);
  const listedAt = new Date();
  const invites = await guild.invites.fetch({ cache: false });
  const tracking = await InviteTracking.findOne({ guildId: guild.id, enabled: true }).lean<IInviteTracking>();
  if (!tracking) return;
  const { gains, snapshot } = diffInviteUses(tracking.snapshot.map(fromStored), [...invites.values()].map(stateOf), time(tracking.snapshotAt));
  const stored = await InviteTracking.updateOne(
    { guildId: guild.id, enabled: true, snapshotAt: tracking.snapshotAt },
    { $set: { snapshot: snapshot.map(toStored), snapshotAt: listedAt } }
  );
  if (stored.modifiedCount) await creditGains(guild.id, gains);
}

let sweeping = false;

async function sweep(client: Client<true>): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  try {
    const tracked = await InviteTracking.find({ enabled: true }, { guildId: 1 }).lean();
    for (const { guildId } of tracked) {
      const guild = client.guilds.cache.get(guildId);
      if (!guild || (await isModuleDisabled(guildId, MODULE))) continue;
      await refresh(guild).catch((error) => console.warn(`[Invites] Could not list invites of ${guildId}:`, (error as Error)?.message ?? error));
      await sleep(GUILD_GAP_MS);
    }
  } finally {
    sweeping = false;
  }
}

async function tracked(guildId: string | undefined): Promise<boolean> {
  if (!guildId || (await isModuleDisabled(guildId, MODULE))) return false;
  return Boolean(await InviteTracking.exists({ guildId, enabled: true }));
}

async function onCreate(invite: Invite): Promise<void> {
  const guildId = invite.guild?.id;
  if (!(await tracked(guildId))) return;
  await InviteTracking.updateOne(
    { guildId, enabled: true, "snapshot.code": { $ne: invite.code } },
    { $push: { snapshot: toStored(stateOf(invite)) } }
  );
}

async function onDelete(invite: Invite): Promise<void> {
  const guildId = invite.guild?.id;
  if (!(await tracked(guildId))) return;
  // The document before the pull, with only the deleted code's last state.
  const before = await InviteTracking.findOneAndUpdate(
    { guildId, enabled: true },
    { $pull: { snapshot: { code: invite.code } } },
    { projection: { snapshot: { $elemMatch: { code: invite.code } } } }
  ).lean<Pick<IInviteTracking, "snapshot">>();
  const last = before?.snapshot?.[0];
  if (last && usedUpOnDelete(fromStored(last), Date.now())) await creditGains(guildId!, new Map([[last.inviterId!, 1]]));
}

/** Snapshots every 10 minutes and the invite events (primary only, see index.ts). */
export function startTracking(client: Client<true>): void {
  const run = () => void sweep(client).catch((error) => console.error("[Invites] Sweep failed:", error));
  run();
  setInterval(run, SWEEP_MS).unref();
}

export function listen(client: Client): void {
  const log = (error: unknown) => console.warn("[Invites] Invite event failed:", (error as Error)?.message ?? error);
  client.on(Events.InviteCreate, (invite) => void onCreate(invite).catch(log));
  client.on(Events.InviteDelete, (invite) => void onDelete(invite).catch(log));
}

// -------------------------------------------------------------- leaderboard

export async function topInviters(guildId: string, limit: number): Promise<LeaderboardRow[]> {
  const rows = await InviteCount.find({ guildId, uses: { $gt: 0 } }, { _id: 0, userId: 1, uses: 1 })
    .sort({ uses: -1, updatedAt: 1 })
    .limit(limit)
    .lean();
  return rows.map((row) => ({ userId: row.userId, value: row.uses }));
}

export async function inviterRank(guildId: string, userId: string): Promise<{ rank: number; value: number } | null> {
  const row = await InviteCount.findOne({ guildId, userId }, { _id: 0, uses: 1 }).lean();
  if (!row || row.uses <= 0) return null;
  const above = await InviteCount.countDocuments({ guildId, uses: { $gt: row.uses } });
  return { rank: above + 1, value: row.uses };
}

// ----------------------------------------------------------------- commands

function isManager(interaction: ChatInputCommandInteraction<"cached">): boolean {
  return interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild);
}

const honesty = () => `-# ${i18n.__("invites.honesty")}`;

export async function viewCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const user = interaction.options.getUser("member") ?? interaction.user;
  const [rank, tracking] = await Promise.all([
    inviterRank(interaction.guildId, user.id),
    InviteTracking.findOne({ guildId: interaction.guildId }, { enabled: 1, snapshot: 1 }).lean<IInviteTracking>()
  ]);
  const head = [`### 📨 ${i18n.__mf("invites.view.title", { user: `<@${user.id}>` })}`];
  head.push(
    rank
      ? i18n.__mf("invites.view.total", { uses: rank.value, rank: rank.rank })
      : i18n.__("invites.view.none")
  );
  const codes = (tracking?.snapshot ?? [])
    .filter((invite) => invite.inviterId === user.id)
    .sort((a, b) => b.uses - a.uses)
    .slice(0, CODES_SHOWN)
    .map((invite) => {
      const limit = invite.maxUses > 0 ? `/${invite.maxUses}` : "";
      const expires = invite.expiresAt ? ` · ${i18n.__mf("invites.view.expires", { time: `<t:${Math.floor(invite.expiresAt.getTime() / 1000)}:R>` })}` : "";
      return `- \`${invite.code}\` · ${i18n.__mf("invites.view.codeUses", { uses: `${invite.uses}${limit}` })}${expires}`;
    });
  const card = new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents((t) => t.setContent(head.join("\n")));
  if (codes.length) {
    card.addTextDisplayComponents((t) => t.setContent([`**${i18n.__("invites.view.codes")}**`, ...codes].join("\n")));
  }
  if (!tracking?.enabled) {
    card.addTextDisplayComponents((t) => t.setContent(`ℹ️ ${i18n.__mf("invites.trackingOffHint", { command: mention("invites", "tracking") })}`));
  }
  card.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents((t) => t.setContent(honesty()));
  return interaction.reply({ components: [card], flags: V2 | EPHEMERAL, allowedMentions: NO_MENTIONS });
}

export async function topCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const rows = await topInviters(interaction.guildId, TOP_LIMIT);
  const lines = rows.length
    ? rows.map((row, i) => `**${i + 1}.** <@${row.userId}> · ${i18n.__mf("invites.board.unit", { value: row.value })}`)
    : [i18n.__mf("invites.top.empty", { command: mention("invites", "tracking") })];
  const card = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((t) => t.setContent([`### 📨 ${i18n.__("invites.top.title")}`, ...lines].join("\n")))
    .addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((t) => t.setContent(honesty()));
  return interaction.reply({ components: [card], flags: V2 | EPHEMERAL, allowedMentions: NO_MENTIONS });
}

export async function trackingCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  if (!isManager(interaction)) return replyPrivately(interaction, `🔒 ${i18n.__("invites.managersOnly")}`);
  const enabled = interaction.options.getBoolean("enabled", true);
  const guildId = interaction.guildId;
  if (!enabled) {
    await InviteTracking.updateOne({ guildId }, { $set: { enabled: false } });
    return replyPrivately(interaction, `⏸️ ${i18n.__("invites.trackingOff")}`);
  }
  if (await InviteTracking.exists({ guildId, enabled: true })) return replyPrivately(interaction, `✅ ${i18n.__("invites.trackingAlreadyOn")}`);
  const missing = missingBotPermissions(interaction.guild, [PermissionFlagsBits.ManageGuild]);
  if (missing.length) return replyPrivately(interaction, `${missingPermissionsMessage(missing)}\n-# ${i18n.__("invites.needsManageServer")}`);

  await interaction.deferReply({ flags: EPHEMERAL });
  const listedAt = new Date();
  const invites = await interaction.guild.invites.fetch({ cache: false }).catch((error) => {
    console.warn(`[Invites] Could not list invites of ${guildId}:`, (error as Error)?.message ?? error);
    return null;
  });
  if (!invites) return interaction.editReply({ content: `⚠️ ${i18n.__("invites.listFailed")}` });
  // The baseline: uses before today belong to nobody's count.
  await InviteTracking.updateOne(
    { guildId },
    { $set: { enabled: true, snapshot: [...invites.values()].map((invite) => toStored(stateOf(invite))), snapshotAt: listedAt } },
    { upsert: true }
  );
  return interaction.editReply({ content: `📨 ${i18n.__mf("invites.trackingOn", { count: invites.size })}` });
}

export async function resetCommand(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  if (!isManager(interaction)) return replyPrivately(interaction, `🔒 ${i18n.__("invites.managersOnly")}`);
  const user = interaction.options.getUser("member");
  if (user) {
    await InviteCount.deleteOne({ guildId: interaction.guildId, userId: user.id });
    return replyPrivately(interaction, `🧹 ${i18n.__mf("invites.resetOne", { user: `<@${user.id}>` })}`);
  }
  const { deletedCount } = await InviteCount.deleteMany({ guildId: interaction.guildId });
  return replyPrivately(interaction, `🧹 ${i18n.__mf("invites.resetAll", { count: deletedCount })}`);
}
