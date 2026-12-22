import { DataError, isRetryable } from './errors.ts';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}
export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/** Keeps every window (e.g. 20 per second AND 100 per 2 minutes) at the same time. Calls are served in order. */
export class RateLimiter {
  private readonly windows: { limit: number; perMs: number }[];
  private readonly clock: Clock;
  private stamps: number[] = [];
  private pausedUntil = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(windows: { limit: number; perMs: number }[], clock: Clock = systemClock) {
    if (!windows.length || windows.some((w) => w.limit < 1 || w.perMs < 1)) throw new Error('rate limit windows must be positive');
    this.windows = windows;
    this.clock = clock;
  }

  /** The server said "wait": nobody goes before that, not only the caller who was told. */
  pause(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.clock.now() + ms);
  }

  acquire(): Promise<void> {
    const turn = this.tail.then(() => this.waitForSlot());
    this.tail = turn;
    return turn;
  }

  private async waitForSlot(): Promise<void> {
    for (;;) {
      const now = this.clock.now();
      const longest = Math.max(...this.windows.map((w) => w.perMs));
      this.stamps = this.stamps.filter((t) => t > now - longest);
      let wait = this.pausedUntil - now;
      for (const w of this.windows) {
        const used = this.stamps.filter((t) => t > now - w.perMs);
        if (used.length >= w.limit) wait = Math.max(wait, used[used.length - w.limit]! + w.perMs - now);
      }
      if (wait <= 0) {
        this.stamps.push(now);
        return;
      }
      await this.clock.sleep(wait);
    }
  }
}

export interface RetryOptions {
  attempts?: number;
  baseMs?: number;
  maxMs?: number;
  clock?: Clock;
  random?: () => number;
}

/** Exponential back-off with jitter; a Retry-After from the server is always respected. */
export async function withRetry<T>(run: (attempt: number) => Promise<T>, o: RetryOptions = {}): Promise<T> {
  const { attempts = 4, baseMs = 500, maxMs = 30_000, clock = systemClock, random = Math.random } = o;
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(attempt);
    } catch (e) {
      if (attempt >= attempts || !isRetryable(e)) throw e;
      const backoff = Math.min(maxMs, baseMs * 2 ** (attempt - 1)) * (0.5 + random() / 2);
      await clock.sleep(Math.max(backoff, (e instanceof DataError && e.retryAfterMs) || 0));
    }
  }
}

/** Bounded cache with expiry. Failures are never cached; equal calls in flight share one request. */
export class TtlCache {
  private readonly entries = new Map<string, { value: unknown; until: number }>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly max: number;
  private readonly clock: Clock;

  constructor(max = 200, clock: Clock = systemClock) {
    this.max = max;
    this.clock = clock;
  }

  get<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && hit.until > this.clock.now()) return Promise.resolve(hit.value as T);
    const running = this.inflight.get(key);
    if (running) return running as Promise<T>;
    const p = load()
      .then((value) => {
        this.entries.delete(key);
        this.entries.set(key, { value, until: this.clock.now() + ttlMs });
        if (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!);
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * One way to call an official source: cache, then rate limit, then retry. The `call` is given by the
 * app (a Tauri command or our server); this layer never sees an API key.
 */
export class SourceClient {
  private readonly limiter: RateLimiter;
  private readonly cache: TtlCache;
  private readonly retry: RetryOptions;

  constructor(limiter: RateLimiter, cache: TtlCache = new TtlCache(), retry: RetryOptions = {}) {
    this.limiter = limiter;
    this.cache = cache;
    this.retry = retry;
  }

  fetch<T>(key: string, ttlMs: number, call: () => Promise<T>): Promise<T> {
    return this.cache.get(key, ttlMs, () =>
      withRetry(async () => {
        await this.limiter.acquire();
        try {
          return await call();
        } catch (e) {
          if (e instanceof DataError && e.code === 'rate_limited' && e.retryAfterMs) this.limiter.pause(e.retryAfterMs);
          throw e;
        }
      }, this.retry),
    );
  }
}
