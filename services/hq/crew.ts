import type { GuildMember, User } from "discord.js";
import { CrewMember, type ICrewMember } from "../../models/CrewMember";
import { ListenerProfile } from "../../models/ListenerProfile";
import { JOIN_PASS_HOURS, JOIN_XP } from "../../shared/crew";
import { utcDay } from "../../shared/usage";
import { DatabaseService } from "../database";
import { withTimeout } from "../growth/logic";
import { awardBonus, levelForXp, tierForLevel } from "../levels/logic";
import { readProfile, writeProfile } from "../levels/store";
import { grantPerkPass } from "../votes";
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
/** Discord: Unknown Member, Unknown User. */
const NOT_A_MEMBER = new Set([10007, 10013]);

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
    return NOT_A_MEMBER.has(Number((error as { code?: unknown })?.code)) ? null : undefined;
  }
}

/** The person's row, created with the next number on their first arrival. */
async function rowFor(userId: string, joinedAt: Date): Promise<ICrewMember> {
  for (let attempt = 0; ; attempt++) {
    const row = await CrewMember.findOne({ userId }).lean<ICrewMember>();
    if (row) return row;
    try {
      const number = (await CrewMember.countDocuments({})) + 1;
      await CrewMember.create({ userId, number, joinedAt, checkedAt: new Date() });
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000 || attempt >= 2) throw error;
    }
  }
}

/** The joining gifts, once per person ever: XP and a pass with the vote perks. */
async function giveGifts(user: User): Promise<boolean> {
  const claim = await CrewMember.updateOne({ userId: user.id, giftsAt: null }, { $set: { giftsAt: new Date() } });
  if (claim.modifiedCount !== 1) return false;
  try {
    const day = utcDay(Date.now());
    await writeProfile({ userId: user.id, username: user.username, guildId: null, day, update: (stats) => awardBonus(stats, JOIN_XP) });
    await grantPerkPass(user.id, JOIN_PASS_HOURS);
    return true;
  } catch (error) {
    // Given back, so the next arrival or card tries again.
    await CrewMember.updateOne({ userId: user.id }, { $set: { giftsAt: null } }).catch(() => undefined);
    throw error;
  }
}

/** Marks a member as crew everywhere. `gifts`: whether this call gave them the joining gifts. */
export async function enroll(member: GuildMember): Promise<{ number: number; gifts: boolean }> {
  const joinedAt = member.joinedAt ?? new Date();
  const row = await rowFor(member.id, joinedAt);
  await CrewMember.updateOne({ userId: member.id }, { $set: { leftAt: null, checkedAt: new Date() } });
  await ListenerProfile.updateOne(
    { userId: member.id },
    { $set: { crewSince: joinedAt }, $inc: { rev: 1 }, $setOnInsert: { username: member.user.username } },
    { upsert: true }
  );
  const gifts = await giveGifts(member.user);
  await syncRoles(member).catch((error) => console.warn(`[HQ] Roles of ${member.id} failed:`, (error as Error)?.message ?? error));
  return { number: row.number, gifts };
}

/** The Crew role and the one of their listener tier. */
async function syncRoles(member: GuildMember): Promise<void> {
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

/** Hourly: who left, and whose level changed. A few people at a time, longest unchecked first. */
export async function checkCrew(now = Date.now()): Promise<void> {
  if (!DatabaseService.getInstance().isReady()) return;
  const rows = await CrewMember.find({ leftAt: null, checkedAt: { $lt: new Date(now - CHECK_AFTER_MS) } })
    .sort({ checkedAt: 1 })
    .limit(CHECK_BATCH)
    .lean<ICrewMember[]>();
  for (const { userId } of rows) {
    const member = await memberOf(userId);
    if (member === undefined) continue;
    if (member === null) {
      await ListenerProfile.updateOne({ userId }, { $set: { crewSince: null }, $inc: { rev: 1 } });
      await CrewMember.updateOne({ userId }, { $set: { leftAt: new Date(now), checkedAt: new Date(now) } });
      continue;
    }
    await syncRoles(member).catch(() => undefined);
    await CrewMember.updateOne({ userId }, { $set: { checkedAt: new Date(now) } });
  }
}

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
