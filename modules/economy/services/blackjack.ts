import { ButtonStyle, type RepliableInteraction } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { BlackjackGame, type IBlackjackGame } from "../models/Games";
import { readAccount } from "./accounts";
import { type Action, betRefusal, canDouble, type Card, deal, handValue, MAX_BET, MIN_BET, newShoe, type Outcome, play, stakeOf } from "./blackjackLogic";
import { type LedgerStep, runTx } from "./ledger";
import { mongoLedger } from "./ledgerStore";
import { questIncrements } from "./questLogic";
import { liveRng, newId } from "./rng";
import { begin } from "./session";
import { ACCENT, button, card, coins, LOSE, num, relTime, respond, tell, WIN, withButtons } from "./ui";

/**
 * /blackjack: one hand against the dealer with Hit, Stand and Double
 * buttons. The bet is taken through the ledger before the cards are shown;
 * the hand is stored in Mongo after every move (with a revision, so two
 * clicks never play twice) and paid through the ledger when it ends. An
 * idle hand stands by itself; the recovery sweep finishes hands a restart
 * interrupted.
 */

export const HAND_TTL_MS = 3 * 60_000;
const PURGE_MS = 86_400_000;
type Game = IBlackjackGame;

async function load(id: string): Promise<Game | null> {
  return BlackjackGame.findById(id).lean<Game>().exec();
}

function resultStat(outcome: Outcome | null): string {
  if (outcome === "blackjack" || outcome === "win") return "stats.bjWon";
  if (outcome === "push") return "stats.bjPush";
  return "stats.bjLost";
}

/** Pays a finished hand (once: the ledger id is the game's) and closes it. */
async function payout(game: Game): Promise<Game> {
  const { state } = game;
  const step: LedgerStep = { userId: game.userId, inc: { [resultStat(state.outcome)]: 1 } };
  if (state.payout > 0) step.wallet = state.payout;
  await runTx(mongoLedger, `bj:${game._id}:pay`, "blackjack-pay", [step]);
  await BlackjackGame.updateOne({ _id: game._id, status: "settling" }, { $set: { status: "done", active: false, purgeAt: new Date(Date.now() + PURGE_MS) } }).exec();
  return { ...game, status: "done", active: false };
}

/** Takes the bet of a new hand; a hand dealt as finished (a blackjack) is paid at once. */
async function takeBet(game: Game, nowMs = Date.now()): Promise<Game | null> {
  const taken = await runTx(mongoLedger, `bj:${game._id}:bet`, "blackjack-bet", [
    { userId: game.userId, wallet: -game.bet, inc: { "stats.bjHands": 1, ...questIncrements("blackjack", 1, nowMs) } }
  ]);
  if (!taken.ok) {
    await BlackjackGame.updateOne({ _id: game._id, status: "new" }, { $set: { status: "void", active: false, purgeAt: new Date(nowMs + PURGE_MS) } }).exec();
    return null;
  }
  const status = game.state.finished ? "settling" : "playing";
  await BlackjackGame.updateOne({ _id: game._id, status: "new" }, { $set: { status } }).exec();
  const next = { ...game, status } as Game;
  return status === "settling" ? payout(next) : next;
}

/**
 * Takes the extra bet of a double; without the coins the hand goes back to
 * playing. The ledger id carries the revision the double claimed, so a
 * refused double can be tried again later with new coins.
 */
async function finishDouble(game: Game): Promise<{ game: Game; refused: boolean }> {
  const taken = await runTx(mongoLedger, `bj:${game._id}:double:${game.rev}`, "blackjack-double", [{ userId: game.userId, wallet: -game.bet }]);
  if (!taken.ok || !game.pending) {
    await BlackjackGame.updateOne({ _id: game._id, status: "doubling" }, { $set: { status: "playing", pending: null }, $inc: { rev: 1 } }).exec();
    return { game: { ...game, status: "playing", pending: null }, refused: true };
  }
  await BlackjackGame.updateOne({ _id: game._id, status: "doubling" }, { $set: { status: "settling", state: game.pending, pending: null }, $inc: { rev: 1 } }).exec();
  return { game: await payout({ ...game, state: game.pending, pending: null, status: "settling" }), refused: false };
}

export type StartResult = { ok: true; game: Game } | { ok: false; reason: "low" | "high" | "funds" | "active" | "busy"; game?: Game };

export async function startHand(userId: string, guildId: string | null, bet: number, nowMs = Date.now()): Promise<StartResult> {
  const account = await readAccount(userId);
  const refusal = betRefusal(bet, account?.wallet ?? 0);
  if (refusal) return { ok: false, reason: refusal };
  const game: Game = {
    _id: newId(),
    userId,
    guildId,
    bet,
    state: deal(newShoe(liveRng), bet),
    pending: null,
    status: "new",
    active: true,
    rev: 0,
    expiresAt: new Date(nowMs + HAND_TTL_MS),
    purgeAt: null
  };
  try {
    await BlackjackGame.create(game);
  } catch (error) {
    if ((error as { code?: number })?.code !== 11000) throw error;
    const open = await BlackjackGame.findOne({ userId, active: true }).lean<Game>().exec();
    return { ok: false, reason: "active", game: open ?? undefined };
  }
  const started = await takeBet(game, nowMs);
  return started ? { ok: true, game: started } : { ok: false, reason: "funds" };
}

export type ActResult = { game: Game | null; refusal?: "notYours" | "funds" };

/** One move. `userId` null: the sweep standing for an idle hand. */
export async function act(gameId: string, userId: string | null, action: Action, nowMs = Date.now()): Promise<ActResult> {
  const game = await load(gameId);
  if (!game) return { game: null };
  if (userId && game.userId !== userId) return { game, refusal: "notYours" };
  if (game.status === "settling") return { game: await payout(game) };
  if (game.status !== "playing") return { game };
  // An idle hand only stands.
  const move: Action = game.expiresAt.getTime() < nowMs ? "stand" : action;

  if (move === "double") {
    if (!canDouble(game.state)) return { game };
    const pending = play(game.state, "double");
    const claimed = await BlackjackGame.updateOne({ _id: game._id, rev: game.rev, status: "playing" }, { $set: { status: "doubling", pending }, $inc: { rev: 1 } }).exec();
    if (claimed.modifiedCount === 0) return { game: await load(gameId) };
    const doubled = await finishDouble({ ...game, status: "doubling", pending, rev: game.rev + 1 });
    return { game: doubled.game, refusal: doubled.refused ? "funds" : undefined };
  }

  const state = play(game.state, move);
  const status = state.finished ? "settling" : "playing";
  const moved = await BlackjackGame.updateOne(
    { _id: game._id, rev: game.rev, status: "playing" },
    { $set: { state, status, expiresAt: new Date(nowMs + HAND_TTL_MS) }, $inc: { rev: 1 } }
  ).exec();
  if (moved.modifiedCount === 0) return { game: await load(gameId) };
  const next: Game = { ...game, state, status, rev: game.rev + 1, expiresAt: new Date(nowMs + HAND_TTL_MS) };
  return { game: status === "settling" ? await payout(next) : next };
}

/** Recovery sweep (primary): finish bets, doubles and payouts a restart cut, and stand idle hands. */
export async function recoverBlackjack(nowMs = Date.now(), staleMs = 60_000): Promise<void> {
  const stale = new Date(nowMs - staleMs);
  const stuck = await BlackjackGame.find({ status: { $in: ["new", "doubling", "settling"] }, updatedAt: { $lt: stale } }).limit(50).lean<Game[]>().exec();
  for (const game of stuck) {
    if (game.status === "new") await takeBet(game, nowMs);
    else if (game.status === "doubling") await finishDouble(game);
    else await payout(game);
  }
  const idle = await BlackjackGame.find({ status: "playing", expiresAt: { $lt: new Date(nowMs) } }).limit(50).lean<Game[]>().exec();
  for (const game of idle) await act(game._id, null, "stand", nowMs);
}

// ------------------------------------------------------------------ render

const cardText = (cards: readonly Card[]) => cards.map((c) => `\`${c}\``).join(" ");

function totalText(cards: readonly Card[]): string {
  const value = handValue(cards);
  return value.soft && value.total < 21 ? i18n.__mf("economy.blackjack.soft", { total: value.total }) : String(value.total);
}

export function renderHand(game: Game) {
  const { state } = game;
  const open = game.status === "playing" || game.status === "doubling" || game.status === "new";
  const dealer = open
    ? `${cardText([state.dealer[0]])} \`🂠\` · **${handValue([state.dealer[0]]).total}+**`
    : `${cardText(state.dealer)} · **${totalText(state.dealer)}**`;
  const hands = [
    `🎩 ${i18n.__("economy.blackjack.dealer")}: ${dealer}`,
    `🫵 ${i18n.__("economy.blackjack.you")}: ${cardText(state.player)} · **${totalText(state.player)}**`
  ].join("\n");
  const stake = stakeOf(state);
  const betLine = `-# ${i18n.__mf("economy.blackjack.bet", { coins: coins(stake) })}${state.doubled ? ` · ${i18n.__("economy.blackjack.doubled")}` : ""}`;

  let accent = ACCENT;
  let result: string | null = null;
  if (game.status === "done" && state.outcome) {
    const net = state.payout - stake;
    accent = net > 0 ? WIN : net < 0 ? LOSE : ACCENT;
    result = `**${i18n.__(`economy.blackjack.outcome.${state.outcome}`)}** ${
      net > 0 ? i18n.__mf("economy.blackjack.won", { coins: coins(net) }) : net < 0 ? i18n.__mf("economy.blackjack.lost", { coins: coins(-net) }) : i18n.__("economy.blackjack.pushBack")
    }`;
  } else if (game.status === "void") {
    result = i18n.__("economy.blackjack.void");
  } else {
    result = `-# ${i18n.__mf("economy.blackjack.idle", { time: relTime(new Date(game.expiresAt).getTime()) })}`;
  }

  const container = card(accent, `🃏 ${i18n.__("economy.blackjack.title")}`, hands, [betLine, result].join("\n"));
  if (game.status === "playing") {
    const buttons = [
      button(`economy:bj:${game._id}:hit`, i18n.__("economy.blackjack.hit"), ButtonStyle.Primary, "➕"),
      button(`economy:bj:${game._id}:stand`, i18n.__("economy.blackjack.stand"), ButtonStyle.Secondary, "✋")
    ];
    if (canDouble(state)) buttons.push(button(`economy:bj:${game._id}:double`, i18n.__mf("economy.blackjack.double", { coins: num(game.bet) }), ButtonStyle.Success, "⏫"));
    return withButtons(container, buttons);
  }
  if (game.status === "done") {
    return withButtons(container, [button(`economy:bjnew:${game.bet}:${game.userId}`, i18n.__mf("economy.blackjack.again", { coins: num(game.bet) }), ButtonStyle.Primary, "🃏")]);
  }
  return container;
}

export function startRefusal(result: Extract<StartResult, { ok: false }>, wallet: number): string {
  switch (result.reason) {
    case "low":
      return `🃏 ${i18n.__mf("economy.blackjack.low", { coins: coins(MIN_BET) })}`;
    case "high":
      return `🃏 ${i18n.__mf("economy.blackjack.high", { coins: coins(MAX_BET) })}`;
    case "funds":
      return `🪙 ${i18n.__mf("economy.blackjack.funds", { wallet: coins(wallet), command: mention("eco", "withdraw") })}`;
    case "active":
      return `🃏 ${i18n.__("economy.blackjack.active")}`;
    default:
      return `⚠️ ${i18n.__("economy.busy")}`;
  }
}

/** /blackjack bet, and "deal again" (update: on the finished card). */
export async function runBlackjack(interaction: RepliableInteraction, bet: number, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = await startHand(interaction.user.id, interaction.guildId, bet);
  if (!result.ok) {
    if (result.reason === "active" && result.game) {
      // Show the open hand again rather than leaving it lost in the channel.
      await tell(interaction, startRefusal(result, session.account.wallet));
      return respond(interaction, renderHand(result.game), { ephemeral: true });
    }
    return tell(interaction, startRefusal(result, session.account.wallet));
  }
  return respond(interaction, renderHand(result.game), { update, notes: session.notes });
}

export async function runMove(interaction: RepliableInteraction, gameId: string, action: Action): Promise<unknown> {
  const { game, refusal } = await act(gameId, interaction.user.id, action);
  if (!game) return tell(interaction, `🃏 ${i18n.__("economy.blackjack.gone")}`);
  if (refusal === "notYours") return tell(interaction, `🃏 ${i18n.__mf("economy.blackjack.notYours", { command: mention("blackjack") })}`);
  await respond(interaction, renderHand(game), { update: true });
  if (refusal === "funds") await tell(interaction, `🪙 ${i18n.__mf("economy.blackjack.doubleFunds", { coins: coins(game.bet) })}`);
}
