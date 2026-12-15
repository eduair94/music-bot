/**
 * A token bucket: `capacity` calls at once, then one more each
 * `periodMs / capacity`. For keeping to a third party's rate (calls a minute)
 * without queueing: a caller that gets no token goes without.
 */
export class TokenBucket {
  private tokens: number;
  private at: number;

  constructor(
    private readonly capacity: number,
    private readonly periodMs: number,
    private readonly now: () => number = Date.now
  ) {
    this.tokens = capacity;
    this.at = now();
  }

  /** Spend a token; false when none is left. */
  take(): boolean {
    const now = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.at) * this.capacity) / this.periodMs);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
