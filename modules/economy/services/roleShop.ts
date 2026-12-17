import { type Client, type Guild, type GuildMember, PermissionFlagsBits, type RepliableInteraction, type Role, StringSelectMenuBuilder } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { type IRolePurchase, RoleListing, RolePurchase } from "../models/RoleShop";
import { runTx } from "./ledger";
import { mongoLedger } from "./ledgerStore";
import { newId } from "./rng";
import { begin } from "./session";
import { ACCENT, card, coins, num, respond, tell, WIN } from "./ui";

/**
 * /roles: a server's role shop. Admins (Manage Roles) put roles up for
 * coins; members buy them. Coins spent are burned. The bot needs Manage
 * Roles and its own highest role above the one it gives; it says so when not.
 */

export const MAX_ROLE_LISTINGS = 25;
export const MAX_ROLE_PRICE = 10_000_000;
const PURGE_MS = 30 * 86_400_000;

export type RoleProblem = "everyone" | "managed" | "botPermission" | "hierarchy";

/** Why the bot could not give this role, or null when it can. */
export function roleProblem(guild: Guild, role: Role): RoleProblem | null {
  if (role.id === guild.id) return "everyone";
  if (role.managed) return "managed";
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) return "botPermission";
  if (role.comparePositionTo(me.roles.highest) >= 0) return "hierarchy";
  return null;
}

function problemText(problem: RoleProblem, role: Role): string {
  return `🔒 ${i18n.__mf(`economy.roles.problem.${problem}`, { role: `<@&${role.id}>` })}`;
}

function isStaff(member: GuildMember): boolean {
  return member.permissions.has(PermissionFlagsBits.ManageRoles) || member.permissions.has(PermissionFlagsBits.ManageGuild);
}

// ------------------------------------------------------------------ admin

export async function runAddRole(interaction: RepliableInteraction<"cached">, role: Role, price: number): Promise<unknown> {
  if (!isStaff(interaction.member)) return tell(interaction, `🔒 ${i18n.__("economy.roles.staffOnly")}`);
  const problem = roleProblem(interaction.guild, role);
  if (problem) return tell(interaction, problemText(problem, role));
  if (!Number.isInteger(price) || price < 1 || price > MAX_ROLE_PRICE) return tell(interaction, `❌ ${i18n.__mf("economy.roles.price", { max: coins(MAX_ROLE_PRICE) })}`);
  const count = await RoleListing.countDocuments({ guildId: interaction.guildId }).exec();
  const exists = await RoleListing.exists({ guildId: interaction.guildId, roleId: role.id }).exec();
  if (!exists && count >= MAX_ROLE_LISTINGS) return tell(interaction, `❌ ${i18n.__mf("economy.roles.full", { max: MAX_ROLE_LISTINGS })}`);
  await RoleListing.updateOne(
    { guildId: interaction.guildId, roleId: role.id },
    { $set: { price, addedBy: interaction.user.id } },
    { upsert: true }
  ).exec();
  return respond(interaction, card(WIN, `🏷️ ${i18n.__("economy.roles.title")}`, i18n.__mf(exists ? "economy.roles.updated" : "economy.roles.added", { role: `<@&${role.id}>`, coins: coins(price) })), { ephemeral: true });
}

export async function runRemoveRole(interaction: RepliableInteraction<"cached">, roleId: string): Promise<unknown> {
  if (!isStaff(interaction.member)) return tell(interaction, `🔒 ${i18n.__("economy.roles.staffOnly")}`);
  const res = await RoleListing.deleteOne({ guildId: interaction.guildId, roleId }).exec();
  return tell(interaction, res.deletedCount ? `🗑️ ${i18n.__mf("economy.roles.removed", { role: `<@&${roleId}>` })}` : `❌ ${i18n.__mf("economy.roles.notListed", { role: `<@&${roleId}>` })}`);
}

// ------------------------------------------------------------------- list

export async function runRoleList(interaction: RepliableInteraction<"cached">): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const listings = await RoleListing.find({ guildId: interaction.guildId }).sort({ price: 1 }).lean().exec();
  const live = listings.filter((l) => interaction.guild.roles.cache.has(l.roleId));
  if (!live.length) {
    return tell(interaction, `🏷️ ${i18n.__mf("economy.roles.empty", { command: mention("roles", "add") })}`);
  }
  const owned = new Set(interaction.member.roles.cache.keys());
  const lines = live.map((l) => `${owned.has(l.roleId) ? "✅" : "▫️"} <@&${l.roleId}> · ${coins(l.price)}`);
  const container = card(ACCENT, `🏷️ ${i18n.__mf("economy.roles.shopTitle", { server: interaction.guild.name })}`, lines.join("\n"), `-# 👛 ${coins(session.account.wallet)} · ${i18n.__mf("economy.roles.hint", { command: mention("roles", "buy") })}`);
  const buyable = live.filter((l) => !owned.has(l.roleId)).slice(0, 25);
  if (buyable.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`economy:rolebuy:${interaction.user.id}`)
      .setPlaceholder(i18n.__("economy.roles.pick"))
      .addOptions(
        buyable.map((l) => ({
          label: (interaction.guild.roles.cache.get(l.roleId)?.name ?? l.roleId).slice(0, 100),
          value: l.roleId,
          description: i18n.__mf("economy.shop.price", { coins: num(l.price) }).slice(0, 100)
        }))
      );
    container.addActionRowComponents((row) => row.setComponents(menu));
  }
  return respond(interaction, container, { notes: session.notes });
}

// -------------------------------------------------------------------- buy

const payTx = (p: IRolePurchase) => runTx(mongoLedger, `role:${p._id}`, "role-buy", [{ userId: p.userId, wallet: -p.price, inc: { "stats.rolesBought": 1 } }]);
const refundTx = (p: IRolePurchase) => runTx(mongoLedger, `role:${p._id}:refund`, "role-refund", [{ userId: p.userId, wallet: p.price, inc: { "stats.rolesBought": -1 } }]);

async function setStatus(id: string, from: IRolePurchase["status"], to: IRolePurchase["status"]): Promise<boolean> {
  const done = to === "granted" || to === "refunded" || to === "failed";
  const res = await RolePurchase.updateOne({ _id: id, status: from }, { $set: { status: to, ...(done ? { purgeAt: new Date(Date.now() + PURGE_MS) } : {}) } }).exec();
  return res.modifiedCount === 1;
}

async function refund(p: IRolePurchase): Promise<void> {
  await refundTx(p);
  await setStatus(p._id, "paid", "refunded");
}

export async function runBuyRole(interaction: RepliableInteraction<"cached">, roleId: string): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const listing = await RoleListing.findOne({ guildId: interaction.guildId, roleId }).lean().exec();
  if (!listing) return tell(interaction, `❌ ${i18n.__mf("economy.roles.notListed", { role: `<@&${roleId}>` })}`);
  const role = interaction.guild.roles.cache.get(roleId);
  if (!role) {
    await RoleListing.deleteOne({ guildId: interaction.guildId, roleId }).exec();
    return tell(interaction, `❌ ${i18n.__("economy.roles.gone")}`);
  }
  if (interaction.member.roles.cache.has(roleId)) return tell(interaction, `✅ ${i18n.__mf("economy.roles.owned", { role: `<@&${roleId}>` })}`);
  const problem = roleProblem(interaction.guild, role);
  if (problem) return tell(interaction, problemText(problem, role));
  if (session.account.wallet < listing.price) {
    return tell(interaction, `🪙 ${i18n.__mf("economy.roles.funds", { coins: coins(listing.price), wallet: coins(session.account.wallet) })}`);
  }

  const purchase: IRolePurchase = { _id: newId(), guildId: interaction.guildId, roleId, userId: interaction.user.id, price: listing.price, status: "paying", purgeAt: null };
  await RolePurchase.create(purchase);
  const paid = await payTx(purchase);
  if (!paid.ok) {
    await setStatus(purchase._id, "paying", "failed");
    return tell(interaction, `🪙 ${i18n.__mf("economy.roles.funds", { coins: coins(listing.price), wallet: coins(session.account.wallet) })}`);
  }
  await setStatus(purchase._id, "paying", "paid");
  try {
    await interaction.member.roles.add(role, i18n.__("economy.roles.auditReason"));
  } catch (error) {
    console.warn(`[Economy] Role ${roleId} in ${interaction.guildId} could not be given:`, (error as Error)?.message ?? error);
    await refund({ ...purchase, status: "paid" });
    return tell(interaction, `⚠️ ${i18n.__mf("economy.roles.addFailed", { role: `<@&${roleId}>` })}`);
  }
  await setStatus(purchase._id, "paid", "granted");
  return respond(interaction, card(WIN, `🏷️ ${i18n.__("economy.roles.title")}`, i18n.__mf("economy.roles.bought", { role: `<@&${roleId}>`, coins: coins(listing.price) })), {
    notes: session.notes
  });
}

/**
 * Recovery sweep (primary): a purchase a restart cut between the payment
 * and the role is finished if the member has the role, else refunded.
 */
export async function recoverRolePurchases(client: Client, nowMs = Date.now(), staleMs = 2 * 60_000): Promise<void> {
  const stuck = await RolePurchase.find({ status: { $in: ["paying", "paid"] }, updatedAt: { $lt: new Date(nowMs - staleMs) } }).limit(50).lean<IRolePurchase[]>().exec();
  for (const p of stuck) {
    if (p.status === "paying") {
      const paid = await payTx(p);
      await setStatus(p._id, "paying", paid.ok ? "paid" : "failed");
      if (!paid.ok) continue;
    }
    const member = await client.guilds.cache.get(p.guildId)?.members.fetch(p.userId).catch(() => null);
    if (member?.roles.cache.has(p.roleId)) await setStatus(p._id, "paid", "granted");
    else await refund({ ...p, status: "paid" });
  }
}
