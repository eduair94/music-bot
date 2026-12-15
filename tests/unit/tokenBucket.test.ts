import { describe, expect, it } from "vitest";
import { TokenBucket } from "../../utils/tokenBucket";

describe("TokenBucket", () => {
  it("gives its whole capacity at once, then one token per refill period", () => {
    let now = 0;
    const bucket = new TokenBucket(3, 60_000, () => now);
    expect([bucket.take(), bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, true, false]);
    now = 19_999;
    expect(bucket.take()).toBe(false);
    now = 20_000;
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  it("never holds more than its capacity after a quiet while", () => {
    let now = 0;
    const bucket = new TokenBucket(2, 1000, () => now);
    now = 1_000_000;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
  });
});
