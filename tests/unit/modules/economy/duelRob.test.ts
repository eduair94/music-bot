import { describe, expect, it } from "vitest";
import { DUEL_MAX_STAKE, DUEL_MIN_STAKE, duelFee, duelPrize, duelRefusal, rollDuel } from "../../../../modules/economy/services/duelLogic";
import { seededRng } from "../../../../modules/economy/services/rng";
import {
  NEW_PLAYER_SHIELD_MS,
  NEW_ROBBER_WAIT_MS,
  ROB_MAX_TAKE,
  ROB_MIN_FINE,
  ROB_MIN_WALLET,
  robChance,
  robOutcome,
  robRefusal
} from "../../../../modules/economy/services/robLogic";

const sum = (d: [number, number]) => d[0] + d[1];

describe("dice duel", () => {
  it("rerolls ties and lets the higher total win", () => {
    const rng = seededRng(4);
    for (let i = 0; i < 2_000; i++) {
      const result = rollDuel(rng);
      const last = result.rolls[result.rolls.length - 1];
      for (const roll of result.rolls.slice(0, -1)) expect(sum(roll.challenger)).toBe(sum(roll.target));
      if (sum(last.challenger) !== sum(last.target)) {
        expect(result.winner).toBe(sum(last.challenger) > sum(last.target) ? "challenger" : "target");
      }
      for (const roll of result.rolls) for (const die of [...roll.challenger, ...roll.target]) expect(die).toBeGreaterThanOrEqual(1);
    }
  });

  it("is fair between the two sides", () => {
    const rng = seededRng(8);
    let challenger = 0;
    for (let i = 0; i < 20_000; i++) if (rollDuel(rng).winner === "challenger") challenger++;
    expect(challenger / 20_000).toBeCloseTo(0.5, 1);
  });

  it("takes a 5% house cut from the pot", () => {
    expect(duelFee(1_000)).toBe(100);
    expect(duelPrize(1_000)).toBe(1_900);
    expect(duelFee(55)).toBe(6);
    expect(duelPrize(55) + duelFee(55)).toBe(110);
  });

  it("refuses bad challenges", () => {
    const base = { challengerId: "a", targetId: "b", targetIsBot: false, stake: 500, wallet: 1_000 };
    expect(duelRefusal(base)).toBeNull();
    expect(duelRefusal({ ...base, targetId: "a" })).toBe("self");
    expect(duelRefusal({ ...base, targetIsBot: true })).toBe("bot");
    expect(duelRefusal({ ...base, stake: DUEL_MIN_STAKE - 1 })).toBe("low");
    expect(duelRefusal({ ...base, stake: DUEL_MAX_STAKE + 1, wallet: 1e9 })).toBe("high");
    expect(duelRefusal({ ...base, wallet: 499 })).toBe("funds");
  });
});

describe("rob", () => {
  const NOW = 1_000 * 86_400_000;
  const veteran = (wallet: number) => ({ wallet, createdAt: 0 });
  const base = {
    robberId: "r",
    targetId: "t",
    targetIsBot: false,
    robber: veteran(1_000),
    target: veteran(5_000),
    robberReadyAt: 0,
    targetShieldUntil: 0,
    nowMs: NOW
  };

  it("protects new players, the recently robbed and empty wallets", () => {
    expect(robRefusal(base)).toBeNull();
    expect(robRefusal({ ...base, targetId: "r" })).toBe("self");
    expect(robRefusal({ ...base, targetIsBot: true })).toBe("bot");
    expect(robRefusal({ ...base, robberReadyAt: NOW + 1 })).toBe("cooldown");
    expect(robRefusal({ ...base, robber: { wallet: 1_000, createdAt: NOW - NEW_ROBBER_WAIT_MS + 1 } })).toBe("robberNew");
    expect(robRefusal({ ...base, robber: veteran(ROB_MIN_WALLET - 1) })).toBe("robberPoor");
    expect(robRefusal({ ...base, target: null })).toBe("targetNew");
    expect(robRefusal({ ...base, target: { wallet: 5_000, createdAt: NOW - NEW_PLAYER_SHIELD_MS + 1 } })).toBe("targetNew");
    expect(robRefusal({ ...base, targetShieldUntil: NOW + 1 })).toBe("targetShield");
    expect(robRefusal({ ...base, target: veteran(ROB_MIN_WALLET - 1) })).toBe("targetPoor");
  });

  it("succeeds less against a richer target, within 25-50%", () => {
    expect(robChance(1_000, 1_000)).toBeCloseTo(0.4);
    expect(robChance(1_000, 100_000)).toBeCloseTo(0.3);
    expect(robChance(1_000, 1e12)).toBe(0.25);
    expect(robChance(1e12, 1)).toBe(0.5);
  });

  it("succeeds about as often as the chance says", () => {
    const rng = seededRng(21);
    let wins = 0;
    for (let i = 0; i < 20_000; i++) if (robOutcome(rng, 1_000, 1_000).success) wins++;
    expect(wins / 20_000).toBeCloseTo(0.4, 1);
  });

  it("takes 10-25% capped by twice the robber's wallet, and fines a failure", () => {
    const rng = seededRng(5);
    for (let i = 0; i < 5_000; i++) {
      const robber = 300 + Math.floor(rng() * 10_000);
      const target = 300 + Math.floor(rng() * 1_000_000);
      const outcome = robOutcome(rng, robber, target);
      if (outcome.success) {
        expect(outcome.amount).toBeGreaterThanOrEqual(1);
        expect(outcome.amount).toBeLessThanOrEqual(Math.min(target * 0.25, robber * 2, ROB_MAX_TAKE));
      } else {
        expect(outcome.fine).toBeGreaterThanOrEqual(Math.min(robber, ROB_MIN_FINE));
        expect(outcome.fine).toBeLessThanOrEqual(robber);
      }
    }
  });
});
