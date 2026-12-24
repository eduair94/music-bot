import { type Activity, ACTIVITIES, itemDef } from "../data/items";
import { EconomyAccount, EconomyMember, type IEconomyAccount, type ToolSlot } from "../models/EconomyAccount";
import { bestSpare, returnsToInventory, shouldEquip } from "./craftLogic";
import { accountChange, mongoLedger } from "./ledgerStore";
import type { LedgerStep } from "./ledger";
import { levelReward, levelsCrossed } from "./progressLogic";
import { questIncrements, stalePeriodKeys, staleClaims } from "./questLogic";
import { rolloverFor, type Rollover, seasonId } from "./seasonLogic";

/**
 * Economy accounts in Mongo: reading, opening, the season rollover and the
 * building blocks every action uses. Each write is one atomic update with
 * its conditions in the filter (see models/EconomyAccount.ts).
 */

export type Account = IEconomyAccount;

const EMPTY_TOOLS = (): Account["tools"] => ({ fish: null, hunt: null, mine: null });

/** The account with every field present (old rows and lean reads may miss some). */
export function normalize(doc: Partial<Account> & { userId: string }): Account {
  return {
    userId: doc.userId,
    wallet: doc.wallet ?? 0,
    vault: doc.vault ?? 0,
    net: doc.net ?? (doc.wallet ?? 0) + (doc.vault ?? 0),
    vaultUpgrades: doc.vaultUpgrades ?? 0,
    xp: doc.xp ?? 0,
    earned: doc.earned ?? 0,
    items: { ...(doc.items ?? {}) },
    tools: { ...EMPTY_TOOLS(), ...(doc.tools ?? {}) },
    caught: { ...(doc.caught ?? {}) },
    cooldowns: { ...(doc.cooldowns ?? {}) },
    effects: { luck: doc.effects?.luck ?? 0, bait: doc.effects?.bait ?? 0 },
    daily: { lastDay: doc.daily?.lastDay ?? null, streak: doc.daily?.streak ?? 0, best: doc.daily?.best ?? 0 },
    quests: { ...(doc.quests ?? {}) },
    questClaims: [...(doc.questClaims ?? [])],
    season: {
      id: doc.season?.id ?? null,
      points: doc.season?.points ?? 0,
      lastId: doc.season?.lastId ?? null,
      lastPoints: doc.season?.lastPoints ?? 0,
      lastTier: doc.season?.lastTier ?? null
    },
    stats: { ...(doc.stats ?? {}) },
    recentTx: [...(doc.recentTx ?? [])],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

export async function readAccount(userId: string): Promise<Account | null> {
  const doc = await EconomyAccount.findOne({ userId }).lean<Account>().exec();
  return doc ? normalize(doc) : null;
}

/** Opens the account if it does not exist yet (in the current season). */
export async function ensureAccount(userId: string, nowMs = Date.now()): Promise<void> {
  try {
    await EconomyAccount.updateOne(
      { userId },
      { $setOnInsert: { userId, "season.id": seasonId(nowMs) } },
      { upsert: true }
    ).exec();
  } catch (error) {
    // Two first actions at once: the other one opened it.
    if ((error as { code?: number })?.code !== 11000) throw error;
  }
}

// ----------------------------------------------------------- server boards

const MEMBER_REFRESH_MS = 6 * 3_600_000;
const memberSeen = new Map<string, number>();

/** Puts the person on this server's boards (at most one write per few hours). */
export async function noteMember(guildId: string, userId: string, nowMs = Date.now()): Promise<void> {
  const key = `${guildId}:${userId}`;
  if (nowMs - (memberSeen.get(key) ?? 0) < MEMBER_REFRESH_MS) return;
  if (memberSeen.size > 50_000) memberSeen.clear();
  memberSeen.set(key, nowMs);
  await EconomyMember.updateOne({ guildId, userId }, { $set: { seenAt: new Date(nowMs) } }, { upsert: true })
    .exec()
    .catch((error: unknown) => {
      if ((error as { code?: number })?.code !== 11000) throw error;
    });
}

// ------------------------------------------------------------------ season

/**
 * Closes a finished season on the account: pays its tier's reward and starts
 * the current season at 0, in one update conditioned on the old season and
 * score, so it pays once even if several bots try at the same moment.
 */
export async function rollSeason(account: Account, nowMs = Date.now()): Promise<Rollover | null> {
  let current = account;
  for (let attempt = 0; attempt < 3; attempt++) {
    const rollover = rolloverFor(current.season, nowMs);
    if (!rollover) return null;
    const { coins, chests } = rollover.reward;
    const res = await EconomyAccount.updateOne(
      { userId: current.userId, "season.id": rollover.ended, "season.points": rollover.points },
      {
        $set: {
          "season.id": seasonId(nowMs),
          "season.points": 0,
          "season.lastId": rollover.ended,
          "season.lastPoints": rollover.points,
          "season.lastTier": rollover.tier?.id ?? null
        },
        ...(coins || chests
          ? { $inc: { ...(coins ? { wallet: coins, net: coins, earned: coins } : {}), ...(chests ? { "items.chest": chests } : {}) } }
          : {})
      }
    ).exec();
    if (res.modifiedCount === 1) return rollover;
    // Points moved since the read (or another bot rolled it): read again.
    const fresh = await readAccount(current.userId);
    if (!fresh) return null;
    current = fresh;
  }
  return null;
}

export interface Touched {
  account: Account;
  /** A season that just closed on this account, to tell the person. */
  rollover: Rollover | null;
}

/** Start of every economy action: open the account, note the server, close a finished season. */
export async function touch(userId: string, guildId: string | null, nowMs = Date.now()): Promise<Touched> {
  await ensureAccount(userId, nowMs);
  if (guildId) await noteMember(guildId, userId, nowMs);
  let account = await readAccount(userId);
  if (!account) throw new Error(`economy: account ${userId} vanished`);
  const rollover = await rollSeason(account, nowMs);
  if (rollover) account = (await readAccount(userId)) ?? account;
  return { account, rollover };
}

// ------------------------------------------------------------- the pieces

/**
 * Counters for coins earned from play: wallet, net worth, lifetime earned,
 * season points and the "earn" quests. Coins moved between players never
 * go through here.
 */
export function mintIncrements(amount: number, nowMs: number): Record<string, number> {
  if (amount <= 0) return {};
  return { "season.points": amount, earned: amount, ...questIncrements("earn", amount, nowMs) };
}

/**
 * One conditional update of an account; returns the account after it, or
 * null when the conditions did not hold (not enough coins, items, cooldown…).
 */
export async function change(step: LedgerStep, extra: { push?: Record<string, unknown>; unset?: string[] } = {}): Promise<Account | null> {
  const { filter, update } = accountChange(step);
  if (extra.push) update.$push = extra.push;
  if (extra.unset?.length) update.$unset = Object.fromEntries(extra.unset.map((path) => [path, ""]));
  const doc = await EconomyAccount.findOneAndUpdate(filter, update, { returnDocument: "after" }).lean<Account>().exec();
  return doc ? normalize(doc) : null;
}

export interface LevelUp {
  level: number;
  coins: number;
}

/**
 * Pays the reward of each level crossed by an XP gain. Each level's reward
 * is a ledger step with its own id, so it is paid once.
 */
export async function payLevelUps(userId: string, xpBefore: number, xpAfter: number): Promise<LevelUp[]> {
  const ups: LevelUp[] = [];
  for (const level of levelsCrossed(xpBefore, xpAfter)) {
    const coins = levelReward(level);
    await mongoLedger.applyStep(`lvl:${userId}:${level}`, { userId, wallet: coins, inc: { earned: coins } });
    ups.push({ level, coins });
  }
  return ups;
}

/** Drops quest counters and claims of past periods (keeps the account small). */
export async function pruneQuests(account: Account, nowMs: number): Promise<void> {
  const periods = stalePeriodKeys(account.quests, nowMs);
  const claims = staleClaims(account.questClaims, nowMs);
  if (!periods.length && !claims.length) return;
  await EconomyAccount.updateOne(
    { userId: account.userId },
    {
      ...(periods.length ? { $unset: Object.fromEntries(periods.map((key) => [`quests.${key}`, ""])) } : {}),
      ...(claims.length ? { $pull: { questClaims: { $in: claims } } } : {})
    }
  ).exec();
}

// ------------------------------------------------------------------- tools

/** Filter matching an equipped slot exactly as it was read. */
function slotIs(activity: Activity, slot: ToolSlot | null): Record<string, unknown> {
  return slot ? { [`tools.${activity}.item`]: slot.item, [`tools.${activity}.durability`]: slot.durability } : { [`tools.${activity}`]: null };
}

export type EquipResult = { ok: true; activity: Activity; replaced: ToolSlot | null; recycled: boolean } | { ok: false; reason: "notTool" | "notOwned" | "busy" };

/** Equip a tool from the inventory; the one it replaces goes back if unused, else it is recycled. */
export async function equipTool(userId: string, itemId: string): Promise<EquipResult> {
  const tool = itemDef(itemId)?.tool;
  if (!tool) return { ok: false, reason: "notTool" };
  const account = await readAccount(userId);
  if (!account || (account.items[itemId] ?? 0) < 1) return { ok: false, reason: "notOwned" };
  const current = account.tools[tool.activity];
  const back = current ? returnsToInventory(current) : false;
  const items: Record<string, number> = { [itemId]: -1 };
  if (current && back) items[current.item] = (items[current.item] ?? 0) + 1;
  const done = await change({
    userId,
    items,
    where: slotIs(tool.activity, current),
    set: { [`tools.${tool.activity}`]: { item: itemId, durability: tool.durability } }
  });
  if (!done) return { ok: false, reason: "busy" };
  return { ok: true, activity: tool.activity, replaced: current, recycled: Boolean(current && !back) };
}

/** After gaining a tool: put it on if the slot is empty or holds a lower tier. */
export async function autoEquip(userId: string, itemId: string): Promise<boolean> {
  const tool = itemDef(itemId)?.tool;
  if (!tool) return false;
  const account = await readAccount(userId);
  if (!account || !shouldEquip(account.tools[tool.activity], itemId)) return false;
  return (await equipTool(userId, itemId)).ok;
}

/** A tool that reached 0: the best spare goes on, or the slot empties. Returns the new tool id, if any. */
export async function replaceBrokenTool(account: Account, activity: Activity): Promise<string | null> {
  const slot = account.tools[activity];
  if (!slot || slot.durability > 0) return null;
  const spare = bestSpare(account.items, activity);
  if (spare) {
    const durability = itemDef(spare)?.tool?.durability ?? 1;
    const done = await change({ userId: account.userId, items: { [spare]: -1 }, where: slotIs(activity, slot), set: { [`tools.${activity}`]: { item: spare, durability } } });
    if (done) return spare;
  }
  await change({ userId: account.userId, where: slotIs(activity, slot), set: { [`tools.${activity}`]: null } });
  return null;
}

/** Activities whose cooldown runs now. */
export function activeCooldowns(account: Account, nowMs: number): Activity[] {
  return ACTIVITIES.filter((activity) => {
    const at = account.cooldowns[activity];
    return at ? new Date(at).getTime() > nowMs : false;
  });
}
