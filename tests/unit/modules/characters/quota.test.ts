import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../services/ai/aiAccess", () => ({
  aiAccess: vi.fn(async () => ({ premium: false, unlimited: false, daily: 3, radioBatches: 3 })),
  consumeQuota: vi.fn(async () => true),
  refundQuota: vi.fn(async () => undefined)
}));

import { aiAccess, consumeQuota, refundQuota } from "../../../../services/ai/aiAccess";
import { characterLimits } from "../../../../modules/characters/services/logic";
import { BurstGate, quotaSteps, reserveSlot, takeDailyQuota } from "../../../../modules/characters/services/quota";

describe("burst limits", () => {
  it("let a few through, then refill over time", () => {
    let now = 0;
    const gate = new BurstGate(2, 60_000, 100, () => now);
    expect(gate.take("u")).toBe(true);
    expect(gate.take("u")).toBe(true);
    expect(gate.take("u")).toBe(false);
    expect(gate.take("other")).toBe(true);
    now = 30_000;
    expect(gate.take("u")).toBe(true);
  });

  it("forget the oldest keys past the cap", () => {
    let now = 0;
    const gate = new BurstGate(1, 60_000, 2, () => now);
    gate.take("a");
    gate.take("b");
    gate.take("c");
    // "a" was dropped, so it starts with a full bucket again.
    expect(gate.take("a")).toBe(true);
  });
});

describe("one request at a time", () => {
  it("refuses a second chat request from the same member until the first is released", () => {
    const first = reserveSlot("chat", "solo", "g-solo");
    expect(typeof first).toBe("object");
    expect(reserveSlot("chat", "solo", "g-solo")).toBe("busy");
    // An image is a separate lane.
    const image = reserveSlot("image", "solo", "g-solo");
    expect(typeof image).toBe("object");
    (first as { release(): void }).release();
    (image as { release(): void }).release();
    expect(typeof reserveSlot("chat", "solo", "g-solo")).toBe("object");
  });

  it("slows down a member who sends too many at once", () => {
    const results: string[] = [];
    for (let i = 0; i < 7; i++) {
      const slot = reserveSlot("chat", "spammer", "g-spam");
      results.push(typeof slot === "string" ? slot : "ok");
      if (typeof slot !== "string") slot.release();
    }
    expect(results.slice(0, 5)).toEqual(["ok", "ok", "ok", "ok", "ok"]);
    expect(results.at(-1)).toBe("slowdown");
  });
});

describe("daily quotas", () => {
  beforeEach(() => vi.clearAllMocks());

  it("count chat per server and per member, images also for the fleet", () => {
    const limits = characterLimits({ premium: false, unlimited: false });
    expect(quotaSteps("chat", limits, "u", "g").map((s) => `${s.bucket}:${s.scope}`)).toEqual(["chat:g", "chatu:u"]);
    expect(quotaSteps("image", limits, "u", "g").map((s) => `${s.bucket}:${s.scope}`)).toEqual(["image:g", "imageu:u", "imagefleet:all"]);
  });

  it("give back the server's use when the member is out", async () => {
    vi.mocked(consumeQuota).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const result = await takeDailyQuota("chat", "u", "g");
    expect(result).toMatchObject({ ok: false, reason: "member" });
    expect(refundQuota).toHaveBeenCalledTimes(1);
    expect(vi.mocked(refundQuota).mock.calls[0].slice(0, 2)).toEqual(["chat", "g"]);
  });

  it("refund every counter taken when the call gives nothing", async () => {
    const result = await takeDailyQuota("image", "u", "g");
    expect(result.ok).toBe(true);
    if (result.ok) await result.allowance.refund();
    expect(vi.mocked(refundQuota).mock.calls.map((c) => `${c[0]}:${c[1]}`)).toEqual(["image:g", "imageu:u", "imagefleet:all"]);
  });

  it("use premium limits for premium members", async () => {
    vi.mocked(aiAccess).mockResolvedValueOnce({ premium: true, unlimited: false, daily: 50, radioBatches: 40 });
    await takeDailyQuota("chat", "u", "g");
    const premium = characterLimits({ premium: true, unlimited: false });
    expect(vi.mocked(consumeQuota).mock.calls[0]).toEqual(["chat", "g", premium.chatServer]);
  });
});
