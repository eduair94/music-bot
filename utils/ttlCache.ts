/**
 * A small in-memory cache with a time to live and a size cap (oldest out
 * first), for answers of public APIs that autocomplete asks for on every
 * keystroke. Concurrent loads of one key share a single request.
 */
export class TtlCache<V> {
  private readonly entries = new Map<string, { until: number; value: V }>();
  private readonly loading = new Map<string, Promise<V>>();

  constructor(
    private readonly ttlMs: number,
    private readonly max = 500,
    private readonly now: () => number = Date.now
  ) {}

  /** The value while it is fresh. */
  get(key: string): V | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (this.now() < hit.until) return hit.value;
    this.entries.delete(key);
    return undefined;
  }

  /** Same as `get`; reads better where a caller only looks without loading. */
  peek(key: string): V | undefined {
    return this.get(key);
  }

  /** Keep `value` for the cache's time to live, or for `ttlMs` when given. */
  set(key: string, value: V, ttlMs = this.ttlMs): void {
    this.entries.delete(key);
    this.entries.set(key, { until: this.now() + ttlMs, value });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value as string);
  }

  /** Drop a key, so the next read loads it again (after a write to what it caches). */
  delete(key: string): void {
    this.entries.delete(key);
  }

  /**
   * The fresh value, or `load`'s (kept when it succeeds, for `ttlOf(value)`
   * when given, e.g. a shorter time for "not found"; a failure is not cached).
   */
  remember(key: string, load: () => Promise<V>, ttlOf?: (value: V) => number): Promise<V> {
    const hit = this.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    const running = this.loading.get(key);
    if (running) return running;
    const promise = load()
      .then((value) => {
        this.set(key, value, ttlOf?.(value));
        return value;
      })
      .finally(() => this.loading.delete(key));
    this.loading.set(key, promise);
    return promise;
  }
}
