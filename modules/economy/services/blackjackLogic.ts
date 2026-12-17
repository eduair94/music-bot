import type { Rng } from "./rng";

/**
 * Pure blackjack: a four-deck shoe, one hand against the dealer, hit, stand
 * or double on the first two cards. The dealer stands on every 17 and peeks
 * for blackjack. Blackjack pays 3:2, a win 1:1, a push returns the bet.
 * No splits or insurance: a hand fits on one card.
 *
 * The state is plain data so the game lives in Mongo between button presses
 * and survives a restart.
 */

export const SUITS = ["♠", "♥", "♦", "♣"] as const;
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
export const SHOE_DECKS = 4;
export const MIN_BET = 50;
export const MAX_BET = 25_000;

/** A card as text: rank then suit, e.g. "10♥", "A♠". */
export type Card = string;

export function newShoe(rng: Rng, decks = SHOE_DECKS): Card[] {
  const cards: Card[] = [];
  for (let d = 0; d < decks; d++) for (const suit of SUITS) for (const rank of RANKS) cards.push(`${rank}${suit}`);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function rankOf(card: Card): string {
  return card.slice(0, -1);
}

function cardPoints(card: Card): number {
  const rank = rankOf(card);
  if (rank === "A") return 11;
  if (rank === "J" || rank === "Q" || rank === "K") return 10;
  return Number(rank);
}

/** Best total of a hand; `soft` when an ace still counts as 11. */
export function handValue(cards: readonly Card[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    total += cardPoints(card);
    if (rankOf(card) === "A") aces++;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0 };
}

export function isBlackjack(cards: readonly Card[]): boolean {
  return cards.length === 2 && handValue(cards).total === 21;
}

export type Outcome = "blackjack" | "win" | "push" | "lose" | "bust" | "dealerBlackjack";

export interface BlackjackState {
  shoe: Card[];
  player: Card[];
  dealer: Card[];
  bet: number;
  doubled: boolean;
  finished: boolean;
  outcome: Outcome | null;
  /** Coins paid back when finished (stake included); 0 on a loss. */
  payout: number;
}

export type Action = "hit" | "stand" | "double";

function draw(state: BlackjackState): Card {
  const card = state.shoe.shift();
  if (!card) throw new Error("blackjack: the shoe is empty");
  return card;
}

/** The stake on the table: the bet, twice it after a double. */
export function stakeOf(state: Pick<BlackjackState, "bet" | "doubled">): number {
  return state.doubled ? state.bet * 2 : state.bet;
}

/** Coins returned for an outcome. */
export function payoutFor(outcome: Outcome, stake: number): number {
  switch (outcome) {
    case "blackjack":
      return stake + Math.floor(stake * 1.5);
    case "win":
      return stake * 2;
    case "push":
      return stake;
    default:
      return 0;
  }
}

function finish(state: BlackjackState, outcome: Outcome): BlackjackState {
  return { ...state, finished: true, outcome, payout: payoutFor(outcome, stakeOf(state)) };
}

/** Dealer draws to 17 (stands on soft 17 too), then the hands are compared. */
function resolve(state: BlackjackState): BlackjackState {
  const next = { ...state, shoe: [...state.shoe], dealer: [...state.dealer] };
  const player = handValue(next.player).total;
  if (player > 21) return finish(next, "bust");
  while (handValue(next.dealer).total < 17) next.dealer.push(draw(next));
  const dealer = handValue(next.dealer).total;
  if (dealer > 21 || player > dealer) return finish(next, "win");
  if (player === dealer) return finish(next, "push");
  return finish(next, "lose");
}

/** Deal a new hand; a blackjack on either side ends it at once. */
export function deal(shoe: Card[], bet: number): BlackjackState {
  const state: BlackjackState = { shoe: [...shoe], player: [], dealer: [], bet, doubled: false, finished: false, outcome: null, payout: 0 };
  state.player.push(draw(state));
  state.dealer.push(draw(state));
  state.player.push(draw(state));
  state.dealer.push(draw(state));
  const player = isBlackjack(state.player);
  const dealer = isBlackjack(state.dealer);
  if (player && dealer) return finish(state, "push");
  if (player) return finish(state, "blackjack");
  if (dealer) return finish(state, "dealerBlackjack");
  return state;
}

export function canDouble(state: BlackjackState): boolean {
  return !state.finished && !state.doubled && state.player.length === 2;
}

/** The state after an action; an action that does not apply returns the state unchanged. */
export function play(state: BlackjackState, action: Action): BlackjackState {
  if (state.finished) return state;
  if (action === "double" && !canDouble(state)) return state;
  const next: BlackjackState = { ...state, shoe: [...state.shoe], player: [...state.player], dealer: [...state.dealer] };
  if (action === "stand") return resolve(next);
  next.player.push(draw(next));
  if (action === "double") {
    next.doubled = true;
    return resolve(next);
  }
  const total = handValue(next.player).total;
  if (total > 21) return finish(next, "bust");
  // 21 stands by itself: there is nothing better to draw for.
  if (total === 21) return resolve(next);
  return next;
}

export function betRefusal(bet: number, wallet: number): "low" | "high" | "funds" | null {
  if (!Number.isInteger(bet) || bet < MIN_BET) return "low";
  if (bet > MAX_BET) return "high";
  if (wallet < bet) return "funds";
  return null;
}
