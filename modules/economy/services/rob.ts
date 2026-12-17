import type { RepliableInteraction, User } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { change, readAccount } from "./accounts";
import { runTx } from "./ledger";
import { mongoLedger } from "./ledgerStore";
import { cooldownLeft } from "./progressLogic";
import { liveRng, newId } from "./rng";
import { ROB_COOLDOWN_MS, ROB_MIN_WALLET, ROB_SHIELD_MS, robChance, robOutcome, robRefusal, type RobRefusal } from "./robLogic";
import { begin } from "./session";
import { card, coins, LOSE, relTime, respond, tell, WIN } from "./ui";

/**
 * /rob: try to take coins from a member's wallet. The robber's cooldown is
 * claimed first (one atomic update, so a double click robs once); a success
 * moves the coins in one ledger transaction that also shields the victim;
 * a failure burns a fine from the robber's wallet.
 */

export type RobResult =
  | { ok: true; success: true; amount: number; chance: number }
  | { ok: true; success: false; fine: number; chance: number }
  | { ok: false; reason: RobRefusal | "gotAway"; readyAt?: number; shieldUntil?: number };

export async function rob(robberId: string, target: User, targetIsMember: boolean, nowMs = Date.now()): Promise<RobResult> {
  const robber = await readAccount(robberId);
  const victim = target.bot ? null : await readAccount(target.id);
  if (!robber) return { ok: false, reason: "robberPoor" };
  const time = (d: Date | undefined) => (d ? new Date(d).getTime() : 0);
  const refusal = robRefusal({
    robberId,
    targetId: target.id,
    targetIsBot: target.bot || !targetIsMember,
    robber: { wallet: robber.wallet, createdAt: time(robber.createdAt) },
    target: victim ? { wallet: victim.wallet, createdAt: time(victim.createdAt) } : null,
    robberReadyAt: time(robber.cooldowns.rob),
    targetShieldUntil: time(victim?.cooldowns.robShield),
    nowMs
  });
  if (refusal) {
    return {
      ok: false,
      reason: refusal,
      readyAt: nowMs + cooldownLeft(robber.cooldowns.rob, nowMs),
      shieldUntil: time(victim?.cooldowns.robShield)
    };
  }

  // Claim the cooldown first: a second click finds it running.
  const claimed = await change({
    userId: robberId,
    where: { $or: [{ "cooldowns.rob": { $exists: false } }, { "cooldowns.rob": { $lte: new Date(nowMs) } }], wallet: { $gte: ROB_MIN_WALLET } },
    set: { "cooldowns.rob": new Date(nowMs + ROB_COOLDOWN_MS) }
  });
  if (!claimed) return { ok: false, reason: "cooldown", readyAt: nowMs + ROB_COOLDOWN_MS };

  const chance = robChance(claimed.wallet, victim!.wallet);
  const outcome = robOutcome(liveRng, claimed.wallet, victim!.wallet);
  if (!outcome.success) {
    // The fine never takes more than the wallet holds at this moment.
    const fined = await change({ userId: robberId, wallet: -outcome.fine, inc: { "stats.robsLost": 1 } });
    return { ok: true, success: false, fine: fined ? outcome.fine : 0, chance };
  }
  const shieldFree = { $or: [{ "cooldowns.robShield": { $exists: false } }, { "cooldowns.robShield": { $lte: new Date(nowMs) } }] };
  const moved = await runTx(mongoLedger, `rob:${newId()}`, "rob", [
    { userId: target.id, wallet: -outcome.amount, where: shieldFree, set: { "cooldowns.robShield": new Date(nowMs + ROB_SHIELD_MS) }, inc: { "stats.robbed": 1 } },
    { userId: robberId, wallet: outcome.amount, inc: { "stats.robsWon": 1 } }
  ]);
  if (!moved.ok) {
    // They spent it or got robbed a moment ago: no robbery, and the robber may try again soon.
    await change({ userId: robberId, set: { "cooldowns.rob": new Date(nowMs) } });
    return { ok: false, reason: "gotAway" };
  }
  return { ok: true, success: true, amount: outcome.amount, chance };
}

function refusalText(result: Extract<RobResult, { ok: false }>, target: User): string {
  const user = `<@${target.id}>`;
  switch (result.reason) {
    case "cooldown":
      return `⏳ ${i18n.__mf("economy.rob.cooldown", { time: relTime(result.readyAt ?? Date.now()) })}`;
    case "targetShield":
      return `🛡️ ${i18n.__mf("economy.rob.targetShield", { user, time: relTime(result.shieldUntil ?? Date.now()) })}`;
    case "robberPoor":
    case "targetPoor":
      return `🪙 ${i18n.__mf(`economy.rob.${result.reason}`, { user, coins: coins(ROB_MIN_WALLET) })}`;
    default:
      return `🛡️ ${i18n.__mf(`economy.rob.${result.reason}`, { user, command: mention("daily") })}`;
  }
}

export async function runRob(interaction: RepliableInteraction, target: User, targetIsMember: boolean): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = await rob(interaction.user.id, target, targetIsMember);
  if (!result.ok) return tell(interaction, refusalText(result, target));
  const user = `<@${target.id}>`;
  const odds = `-# ${i18n.__mf("economy.rob.odds", { chance: Math.round(result.chance * 100) })} · ${i18n.__mf("economy.rob.next", { time: relTime(Date.now() + ROB_COOLDOWN_MS) })}`;
  const container = result.success
    ? card(WIN, `🦹 ${i18n.__("economy.rob.title")}`, i18n.__mf("economy.rob.success", { user, coins: coins(result.amount) }), `${odds}\n-# ${i18n.__mf("economy.rob.vaultTip", { command: mention("eco", "deposit") })}`)
    : card(LOSE, `🚨 ${i18n.__("economy.rob.title")}`, i18n.__mf("economy.rob.caught", { user, coins: coins(result.fine) }), odds);
  return respond(interaction, container, { notes: session.notes });
}
