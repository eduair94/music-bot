import { describe, expect, it } from "vitest";
import {
  betRefusal,
  canDouble,
  deal,
  handValue,
  isBlackjack,
  MAX_BET,
  MIN_BET,
  newShoe,
  payoutFor,
  play,
  SHOE_DECKS
} from "../../../../modules/economy/services/blackjackLogic";
import { seededRng } from "../../../../modules/economy/services/rng";

/** A shoe dealt in order: player, dealer, player, dealer, then draws. */
const shoe = (...ranks: string[]) => ranks.map((rank, i) => `${rank}${["♠", "♥", "♦", "♣"][i % 4]}`);

describe("blackjack hands", () => {
  it("counts aces soft and hard", () => {
    expect(handValue(shoe("A", "6"))).toEqual({ total: 17, soft: true });
    expect(handValue(shoe("A", "6", "10"))).toEqual({ total: 17, soft: false });
    expect(handValue(shoe("A", "A", "9"))).toEqual({ total: 21, soft: true });
    expect(handValue(shoe("K", "Q", "5")).total).toBe(25);
    expect(isBlackjack(shoe("A", "J"))).toBe(true);
    expect(isBlackjack(shoe("A", "5", "5"))).toBe(false);
  });

  it("builds a full shuffled shoe, the same for the same seed", () => {
    const a = newShoe(seededRng(1));
    expect(a).toHaveLength(52 * SHOE_DECKS);
    expect(new Set(a).size).toBe(52);
    expect(newShoe(seededRng(1))).toEqual(a);
    expect(newShoe(seededRng(2))).not.toEqual(a);
  });
});

describe("blackjack rounds", () => {
  it("pays a natural 3:2 at once", () => {
    const hand = deal(shoe("A", "9", "K", "7"), 100);
    expect(hand).toMatchObject({ finished: true, outcome: "blackjack", payout: 250 });
  });

  it("ends on the dealer's natural, and pushes when both have one", () => {
    expect(deal(shoe("9", "A", "K", "Q"), 100)).toMatchObject({ outcome: "dealerBlackjack", payout: 0 });
    expect(deal(shoe("A", "A", "K", "Q"), 100)).toMatchObject({ outcome: "push", payout: 100 });
  });

  it("busts on a hit over 21", () => {
    const hand = play(deal(shoe("10", "9", "6", "7", "K"), 100), "hit");
    expect(hand).toMatchObject({ finished: true, outcome: "bust", payout: 0 });
  });

  it("dealer draws to 17 and stands on soft 17", () => {
    // Player 19; dealer 6 + A = soft 17: stands, player wins.
    const soft17 = play(deal(shoe("10", "6", "9", "A"), 100), "stand");
    expect(soft17.dealer).toHaveLength(2);
    expect(soft17).toMatchObject({ outcome: "win", payout: 200 });
    // Dealer 10 + 4, draws a 3: 17, player 17: push.
    const push = play(deal(shoe("10", "10", "7", "4", "3"), 100), "stand");
    expect(push.dealer).toHaveLength(3);
    expect(push).toMatchObject({ outcome: "push", payout: 100 });
  });

  it("stands by itself on 21", () => {
    const hand = play(deal(shoe("5", "10", "6", "8", "K", "9"), 100), "hit");
    expect(hand.finished).toBe(true);
    expect(handValue(hand.player).total).toBe(21);
  });

  it("doubles the stake for one card, only on the first two", () => {
    const start = deal(shoe("5", "10", "6", "7", "10", "9"), 100);
    expect(canDouble(start)).toBe(true);
    const doubled = play(start, "double");
    expect(doubled).toMatchObject({ doubled: true, finished: true, outcome: "win", payout: 400 });
    expect(doubled.player).toHaveLength(3);

    const afterHit = play(deal(shoe("2", "10", "3", "7", "2", "9"), 100), "hit");
    expect(canDouble(afterHit)).toBe(false);
    expect(play(afterHit, "double")).toBe(afterHit);
  });

  it("ignores moves on a finished hand and never mutates the old state", () => {
    const start = deal(shoe("10", "10", "6", "7", "K"), 100);
    const copy = JSON.parse(JSON.stringify(start));
    const done = play(start, "hit");
    expect(start).toEqual(copy);
    expect(play(done, "stand")).toBe(done);
  });

  it("pays by outcome", () => {
    expect(payoutFor("win", 300)).toBe(600);
    expect(payoutFor("blackjack", 75)).toBe(75 + 112);
    expect(payoutFor("push", 300)).toBe(300);
    expect(payoutFor("lose", 300)).toBe(0);
    expect(payoutFor("bust", 300)).toBe(0);
  });

  it("refuses bets out of range or over the wallet", () => {
    expect(betRefusal(MIN_BET - 1, 1e9)).toBe("low");
    expect(betRefusal(MAX_BET + 1, 1e9)).toBe("high");
    expect(betRefusal(500, 499)).toBe("funds");
    expect(betRefusal(10.5 + MIN_BET, 1e9)).toBe("low");
    expect(betRefusal(500, 500)).toBeNull();
  });

  it("keeps a house edge over many seeded hands with a simple strategy", () => {
    const rng = seededRng(123);
    let staked = 0;
    let returned = 0;
    for (let i = 0; i < 5_000; i++) {
      let hand = deal(newShoe(rng), 100);
      while (!hand.finished) hand = play(hand, handValue(hand.player).total < 17 ? "hit" : "stand");
      staked += 100;
      returned += hand.payout;
    }
    const rtp = returned / staked;
    expect(rtp).toBeGreaterThan(0.85);
    expect(rtp).toBeLessThan(1);
  });
});
