import { ButtonStyle, type RepliableInteraction, type User } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { Duel, type DuelStatus, type IDuel } from "../models/Games";
import { ensureAccount, readAccount } from "./accounts";
import { DUEL_MAX_STAKE, DUEL_MIN_STAKE, DUEL_TTL_MS, duelFee, duelPrize, duelRefusal, rollDuel, type Side } from "./duelLogic";
import { runTx } from "./ledger";
import { mongoLedger } from "./ledgerStore";
import { questIncrements } from "./questLogic";
import { liveRng, newId } from "./rng";
import { begin } from "./session";
import { ACCENT, button, card, coins, LOSE, relTime, respond, tell, V2, WIN, withButtons } from "./ui";

/**
 * /duel: challenge a member to a dice duel for coins. The challenger's stake
 * is held (escrow) when the challenge goes up; accepting takes the target's
 * stake and pays the winner in one ledger transaction. Declined, cancelled or
 * expired challenges give the stake back. Every step is restart-safe: the
 * recovery sweep re-drives whatever a restart interrupted.
 */

const PURGE_MS = 86_400_000;

type DuelDoc = IDuel;

const escrowTx = (duel: DuelDoc) =>
  runTx(mongoLedger, `duel:${duel._id}:escrow`, "duel-escrow", [{ userId: duel.challengerId, wallet: -duel.stake }]);

const refundTx = (duel: DuelDoc) => runTx(mongoLedger, `duel:${duel._id}:refund`, "duel-refund", [{ userId: duel.challengerId, wallet: duel.stake }]);

/** The target's stake in, the prize out, both counted: one transaction. */
function settleTx(duel: DuelDoc) {
  if (!duel.result || !duel.settleId) throw new Error(`duel ${duel._id} has no result`);
  const winner = duel.result.winner === "challenger" ? duel.challengerId : duel.targetId;
  const loser = winner === duel.challengerId ? duel.targetId : duel.challengerId;
  const now = Date.now();
  return runTx(mongoLedger, `duel:${duel._id}:settle:${duel.settleId}`, "duel-settle", [
    { userId: duel.targetId, wallet: -duel.stake },
    { userId: winner, wallet: duelPrize(duel.stake), inc: { "stats.duelsWon": 1, ...questIncrements("duel", 1, now) } },
    { userId: loser, inc: { "stats.duelsLost": 1, ...questIncrements("duel", 1, now) } }
  ]);
}

async function setStatus(id: string, from: DuelStatus, set: Partial<DuelDoc>): Promise<boolean> {
  const res = await Duel.updateOne({ _id: id, status: from }, { $set: set }).exec();
  return res.modifiedCount === 1;
}

const purge = () => new Date(Date.now() + PURGE_MS);

export type ChallengeResult = { ok: true; duel: DuelDoc } | { ok: false; reason: "self" | "bot" | "low" | "high" | "funds" };

export async function challenge(guildId: string, challengerId: string, target: User, stake: number, nowMs = Date.now()): Promise<ChallengeResult> {
  const account = await readAccount(challengerId);
  const refusal = duelRefusal({ challengerId, targetId: target.id, targetIsBot: target.bot, stake, wallet: account?.wallet ?? 0 });
  if (refusal) return { ok: false, reason: refusal };
  await ensureAccount(target.id, nowMs);
  const duel: DuelDoc = {
    _id: newId(),
    guildId,
    challengerId,
    targetId: target.id,
    stake,
    status: "escrow",
    result: null,
    settleId: null,
    refunded: false,
    expiresAt: new Date(nowMs + DUEL_TTL_MS),
    purgeAt: null
  };
  await Duel.create(duel);
  const held = await escrowTx(duel);
  if (!held.ok) {
    await setStatus(duel._id, "escrow", { status: "failed", purgeAt: purge() });
    return { ok: false, reason: "funds" };
  }
  await setStatus(duel._id, "escrow", { status: "open" });
  return { ok: true, duel: { ...duel, status: "open" } };
}

export type AnswerResult = { duel: DuelDoc | null; refusal?: "notYours" | "funds" | "over" };

/** Accept: claim the duel, roll, then take the stake and pay the winner. */
export async function accept(id: string, userId: string, nowMs = Date.now()): Promise<AnswerResult> {
  const duel = await Duel.findById(id).lean<DuelDoc>().exec();
  if (!duel) return { duel: null };
  if (duel.targetId !== userId) return { duel, refusal: "notYours" };
  if (duel.status !== "open" || duel.expiresAt.getTime() < nowMs) return { duel, refusal: "over" };
  const target = await readAccount(userId);
  if ((target?.wallet ?? 0) < duel.stake) return { duel, refusal: "funds" };
  const result = rollDuel(liveRng);
  const settleId = newId();
  if (!(await setStatus(id, "open", { status: "accepted", result, settleId }))) return { duel: await Duel.findById(id).lean<DuelDoc>().exec(), refusal: "over" };
  return settle({ ...duel, status: "accepted", result, settleId });
}

async function settle(duel: DuelDoc): Promise<AnswerResult> {
  const paid = await settleTx(duel);
  if (!paid.ok) {
    // The target spent the coins between the check and the roll: the challenge stays open.
    await setStatus(duel._id, "accepted", { status: "open", result: null, settleId: null });
    return { duel: { ...duel, status: "open", result: null, settleId: null }, refusal: "funds" };
  }
  await setStatus(duel._id, "accepted", { status: "settled", purgeAt: purge() });
  return { duel: { ...duel, status: "settled" } };
}

/** Decline (target), cancel (challenger) or expire (the sweep): close it and give the stake back. */
export async function close(id: string, userId: string | null, nowMs = Date.now()): Promise<AnswerResult> {
  const duel = await Duel.findById(id).lean<DuelDoc>().exec();
  if (!duel) return { duel: null };
  let status: DuelStatus;
  if (userId === null) status = "expired";
  else if (userId === duel.targetId) status = "declined";
  else if (userId === duel.challengerId) status = "cancelled";
  else return { duel, refusal: "notYours" };
  if (duel.status !== "open") return { duel, refusal: "over" };
  if (duel.expiresAt.getTime() < nowMs) status = "expired";
  if (!(await setStatus(id, "open", { status }))) return { duel: await Duel.findById(id).lean<DuelDoc>().exec(), refusal: "over" };
  return { duel: await refund({ ...duel, status }) };
}

async function refund(duel: DuelDoc): Promise<DuelDoc> {
  await refundTx(duel);
  await Duel.updateOne({ _id: duel._id, refunded: false }, { $set: { refunded: true, purgeAt: purge() } }).exec();
  return { ...duel, refunded: true };
}

/** Recovery sweep (primary): finish escrows, settlements and refunds a restart cut; expire old challenges. */
export async function recoverDuels(nowMs = Date.now(), staleMs = 60_000): Promise<void> {
  const stale = new Date(nowMs - staleMs);
  for (const duel of await Duel.find({ status: "escrow", updatedAt: { $lt: stale } }).limit(50).lean<DuelDoc[]>().exec()) {
    const held = await escrowTx(duel);
    await setStatus(duel._id, "escrow", held.ok ? { status: "open" } : { status: "failed", purgeAt: purge() });
  }
  for (const duel of await Duel.find({ status: "accepted", updatedAt: { $lt: stale } }).limit(50).lean<DuelDoc[]>().exec()) await settle(duel);
  for (const duel of await Duel.find({ status: { $in: ["declined", "cancelled", "expired"] }, refunded: false, updatedAt: { $lt: stale } }).limit(50).lean<DuelDoc[]>().exec()) {
    await refund(duel);
  }
  for (const duel of await Duel.find({ status: "open", expiresAt: { $lt: new Date(nowMs) } }).limit(50).lean<DuelDoc[]>().exec()) await close(duel._id, null, nowMs);
}

// ------------------------------------------------------------------ render

const DICE = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
const diceText = (dice: [number, number]) => `${DICE[dice[0]]}${DICE[dice[1]]} **${dice[0] + dice[1]}**`;

export function renderDuel(duel: DuelDoc) {
  const who = `<@${duel.challengerId}> ⚔️ <@${duel.targetId}>`;
  const stakes = i18n.__mf("economy.duel.stakes", { stake: coins(duel.stake), prize: coins(duelPrize(duel.stake)), fee: coins(duelFee(duel.stake)) });
  if (duel.status === "settled" && duel.result) {
    const winner: Side = duel.result.winner;
    const winnerId = winner === "challenger" ? duel.challengerId : duel.targetId;
    const rolls = duel.result.rolls
      .map((roll, i) => `${i + 1}. <@${duel.challengerId}> ${diceText(roll.challenger)} · <@${duel.targetId}> ${diceText(roll.target)}`)
      .join("\n");
    const ties = duel.result.rolls.length > 1 ? `\n-# ${i18n.__mf("economy.duel.ties", { count: duel.result.rolls.length - 1 })}` : "";
    return card(WIN, `🎲 ${i18n.__("economy.duel.title")}`, who, `${rolls}${ties}`, `🏆 ${i18n.__mf("economy.duel.winner", { user: `<@${winnerId}>`, coins: coins(duelPrize(duel.stake)) })}`);
  }
  if (duel.status === "open" || duel.status === "accepted" || duel.status === "escrow") {
    const container = card(
      ACCENT,
      `🎲 ${i18n.__("economy.duel.title")}`,
      `${who}\n${i18n.__mf("economy.duel.challenge", { user: `<@${duel.targetId}>` })}`,
      `${stakes}\n-# ${i18n.__mf("economy.duel.expires", { time: relTime(new Date(duel.expiresAt).getTime()) })}`
    );
    if (duel.status !== "open") return container;
    return withButtons(container, [
      button(`economy:duel:${duel._id}:accept`, i18n.__("economy.duel.accept"), ButtonStyle.Success, "🎲"),
      button(`economy:duel:${duel._id}:decline`, i18n.__("economy.duel.decline"), ButtonStyle.Secondary, "✋"),
      button(`economy:duel:${duel._id}:cancel`, i18n.__("economy.duel.cancel"), ButtonStyle.Danger)
    ]);
  }
  const key = duel.status === "failed" ? "failed" : duel.status;
  return card(LOSE, `🎲 ${i18n.__("economy.duel.title")}`, who, i18n.__mf(`economy.duel.closed.${key}`, { coins: coins(duel.stake) }));
}

export function challengeRefusal(reason: Extract<ChallengeResult, { ok: false }>["reason"], wallet: number): string {
  if (reason === "funds") return `🪙 ${i18n.__mf("economy.duel.funds", { wallet: coins(wallet), command: mention("eco", "withdraw") })}`;
  if (reason === "low") return `🎲 ${i18n.__mf("economy.duel.low", { coins: coins(DUEL_MIN_STAKE) })}`;
  if (reason === "high") return `🎲 ${i18n.__mf("economy.duel.high", { coins: coins(DUEL_MAX_STAKE) })}`;
  return `🎲 ${i18n.__(`economy.duel.${reason}`)}`;
}

export async function runDuel(interaction: RepliableInteraction, target: User, stake: number): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  if (!interaction.guildId) return tell(interaction, `❌ ${i18n.__("common.guild_only")}`);
  const result = await challenge(interaction.guildId, interaction.user.id, target, stake);
  if (!result.ok) return tell(interaction, challengeRefusal(result.reason, session.account.wallet));
  // The one place the economy pings someone: the person challenged.
  return interaction.reply({ components: [renderDuel(result.duel)], flags: V2, allowedMentions: { users: [target.id] } });
}

export async function runAnswer(interaction: RepliableInteraction, id: string, answer: "accept" | "decline" | "cancel"): Promise<unknown> {
  const outcome = answer === "accept" ? await accept(id, interaction.user.id) : await close(id, interaction.user.id);
  if (!outcome.duel) return tell(interaction, `🎲 ${i18n.__("economy.duel.gone")}`);
  if (outcome.refusal === "notYours") return tell(interaction, `🎲 ${i18n.__(answer === "cancel" ? "economy.duel.notChallenger" : "economy.duel.notTarget")}`);
  if (outcome.refusal === "funds") {
    const wallet = (await readAccount(interaction.user.id))?.wallet ?? 0;
    return tell(interaction, `🪙 ${i18n.__mf("economy.duel.acceptFunds", { coins: coins(outcome.duel.stake), wallet: coins(wallet) })}`);
  }
  return respond(interaction, renderDuel(outcome.duel), { update: true });
}
