import type { GuildMember, User } from "discord.js";
import { CrewMember, type ICrewMember } from "../../models/CrewMember";
import { ListenerProfile } from "../../models/ListenerProfile";
import { JOIN_PASS_HOURS, JOIN_XP } from "../../shared/crew";
import { utcDay } from "../../shared/usage";
import { DatabaseService } from "../database";
import { withTimeout } from "../growth/logic";
import { awardBonus, levelForXp, tierForLevel } from "../levels/logic";
import { readProfile, writeProfile } from "../levels/store";
import { grantJoinPass } from "../votes";
import type { HqContext } from "./context";
import { CREW_ROLE, tierRoleChanges } from "./logic";

/**
 * Crew: the members of the official server and what they get for it. The
 * profile's `crewSince` carries it to every bot (card edition, extra XP), the
 * `crewmembers` row keeps the number, the dates and that the gifts were given.
 *
 * The bot has no member list (privileged intent), so people are noticed when
 * they arrive (arrivals.ts) or when they open their own card, and a batch is
 * checked every hour for who left.
 */

const CHECK_AFTER_MS = 6 * 3_600_000;
const CHECK_BATCH = 50;
const NOTICE_TIMEOUT_MS = 1_500;
const PENDING_BATCH = 10;
const NUMBER_TRIES = 5;

/** Discord's "Unknown Member" and "Unknown User": the person is not in the server (any more). */
export function isGone(error: unknown): boolean {
  return [10007, 10013].includes(Number((error as { code?: unknown })?.code));
}

let hq: HqContext | null = null;
export function setCrewContext(context: HqContext): void {
  hq = context;
}

/** The member, null when they are not in the server, undefined when Discord did not say. */
async function memberOf(userId: string): Promise<GuildMember | null | undefined> {
  const guild = hq?.guild();
  if (!guild) return undefined;
  try {
    return await guild.members.fetch({ user: userId, cache: false, force: true });
  } catch (error) {
    return isGone(error) ? null : undefined;
  }
}

/** The person's row, created with the next number on their first arrival. */
async function rowFor(userId: string, joinedAt: Date): Promise<ICrewMember> {
  for (let attempt = 0; ; attempt++) {
    const row = await CrewMember.findOne({ userId }).lean<ICrewMember>();
    if (row) return row;
    try {
      // After the highest one, not the count: a row deleted by hand would make the count a taken number for good.
      const last = await CrewMember.findOne({}).sort({ number: -1 }).lean<ICrewMember>();
      await CrewMember.create({ userId, number: (last?.number ?? 0) + 1, joinedAt, checkedAt: new Date() });
    } catch (error) {
      // Two arrivals at once: the same person, or the same number.
      if ((error as { code?: number })?.code !== 11000 || attempt >= NUMBER_TRIES) throw error;
    }
  }
}

/** The joining gifts, once per person ever: XP and a pass with the vote perks. */
async function giveGifts(user: User): Promise<void> {
  const claim = await CrewMember.updateOne({ userId: user.id, giftsAt: null }, { $set: { giftsAt: new Date() } });
  if (claim.modifiedCount !== 1) return;
  try {
    // The XP goes last: a repeated pass changes nothing, repeated XP would add up.
    await grantJoinPass(user.id, JOIN_PASS_HOURS);
    const day = utcDay(Date.now());
    const award = await writeProfile({ userId: user.id, username: user.username, guildId: null, day, update: (stats) => awardBonus(stats, JOIN_XP) });
    if (!award) throw new Error("the joining XP could not be stored");
  } catch (error) {
    // Given back, so the next arrival or card tries again.
    await CrewMember.updateOne({ userId: user.id }, { $set: { giftsAt: null } }).catch(() => undefined);
    throw error;
  }
}

/** Marks a member as crew everywhere. `gifts`: whether they got the joining gifts with this stay, not an earlier one. */
export async function enroll(member: GuildMember): Promise<{ number: number; gifts: boolean }> {
  const joinedAt = member.joinedAt ?? new Date();
  const row = await rowFor(member.id, joinedAt);
  await CrewMember.updateOne({ userId: member.id }, { $set: { leftAt: null, pending: member.pending, checkedAt: new Date() } });
  await ListenerProfile.updateOne(
    { userId: member.id },
    { $set: { crewSince: joinedAt }, $inc: { rev: 1 }, $setOnInsert: { username: member.user.username } },
    { upsert: true }
  );
  await giveGifts(member.user);
  const giftsAt = (await CrewMember.findOne({ userId: member.id }).lean<ICrewMember>())?.giftsAt;
  await syncRoles(member).catch((error) => console.warn(`[HQ] Roles of ${member.id} failed:`, (error as Error)?.message ?? error));
  return { number: row.number, gifts: Boolean(giftsAt && new Date(giftsAt) >= joinedAt) };
}

/** The Crew role and the one of their listener tier, once they accepted the rules. */
async function syncRoles(member: GuildMember): Promise<void> {
  if (member.pending) return;
  const profile = await readProfile(member.id);
  const held = member.roles.cache.map((r) => r.name.replace(/^[^\p{L}\p{N}]+/u, "").trim());
  const { add, remove } = tierRoleChanges(tierForLevel(levelForXp(profile?.xp ?? 0)).id, held);
  const wanted = [held.includes(CREW_ROLE) ? null : CREW_ROLE, add];
  for (const name of wanted) {
    const role = name ? hq?.role(name) : null;
    if (role) await member.roles.add(role, "Crew of the official server");
  }
  for (const name of remove) {
    const role = hq?.role(name);
    if (role) await member.roles.remove(role, "Listener level changed");
  }
}

async function checkMembers(filter: Record<string, unknown>, limit: number, now: number): Promise<void> {
  if (!DatabaseService.getInstance().isReady()) return;
  // Longest unchecked first, so nobody waits behind people who never change.
  const rows = await CrewMember.find({ leftAt: null, ...filter }).sort({ checkedAt: 1 }).limit(limit).lean<ICrewMember[]>();
  const checkedAt = new Date(now);
  for (const { userId } of rows) {
    const member = await memberOf(userId);
    if (member === undefined) continue;
    if (member === null) {
      await ListenerProfile.updateOne({ userId }, { $set: { crewSince: null }, $inc: { rev: 1 } });
      await CrewMember.updateOne({ userId }, { $set: { leftAt: checkedAt, pending: false, checkedAt } });
      continue;
    }
    await syncRoles(member).catch((error) => console.warn(`[HQ] Roles of ${userId} failed:`, (error as Error)?.message ?? error));
    await CrewMember.updateOne({ userId }, { $set: { pending: member.pending, checkedAt } });
  }
}

/** Hourly: who left, and whose level changed. */
export const checkCrew = (now = Date.now()): Promise<void> => checkMembers({ checkedAt: { $lt: new Date(now - CHECK_AFTER_MS) } }, CHECK_BATCH, now);

/** Every minute: who accepted the rules and can have their roles now. */
export const checkPending = (now = Date.now()): Promise<void> => checkMembers({ pending: true }, PENDING_BATCH, now);

/**
 * Whether someone looking at their own card is crew. Members who joined
 * before crew existed are enrolled here. Quick or not at all; never throws.
 */
export async function isCrew(user: User): Promise<boolean> {
  try {
    const profile = await readProfile(user.id);
    if (profile?.crewSince) return true;
    const look = async () => {
      const member = await memberOf(user.id);
      if (!member) return false;
      await enroll(member);
      return true;
    };
    return await withTimeout(look(), NOTICE_TIMEOUT_MS, false);
  } catch {
    return false;
  }
}
