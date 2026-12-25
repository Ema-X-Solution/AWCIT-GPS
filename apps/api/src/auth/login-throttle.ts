/** How many keys are held before the expired ones are cleared out. */
const SWEEP_AT = 10_000;

/**
 * Login attempts per key (address + email) inside a window. The api sits behind one proxy, so the
 * address is only as good as the proxy's forwarding, but it still turns an online guessing run into
 * something slow enough to notice. In memory on purpose: one api container, and a restart clearing
 * the counters is acceptable.
 */
export class LoginThrottle {
  private readonly attempts = new Map<string, number[]>();

  constructor(private readonly max = 10, private readonly windowMs = 15 * 60_000) {}

  /** Seconds the caller still has to wait, or 0 when it may try now. */
  blocked(key: string, now: number = Date.now()): number {
    const recent = (this.attempts.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length === 0) this.attempts.delete(key); else this.attempts.set(key, recent);
    if (recent.length < this.max) return 0;
    return Math.max(1, Math.ceil((this.windowMs - (now - recent[0])) / 1000));
  }

  /** Counts one attempt and answers 0, or answers the wait and counts nothing. */
  take(key: string, now: number = Date.now()): number {
    const wait = this.blocked(key, now);
    if (wait > 0) return wait;
    if (this.attempts.size >= SWEEP_AT) this.sweep(now);
    this.attempts.set(key, [...(this.attempts.get(key) ?? []), now]);
    return 0;
  }

  /** Drops the keys whose window has passed: a key that is never tried again is never read again. */
  private sweep(now: number): void {
    for (const [key, times] of this.attempts) {
      if (now - times[times.length - 1] >= this.windowMs) this.attempts.delete(key);
    }
  }

  /** A successful login clears the key, so the limit only counts attempts that failed. */
  clear(key: string): void { this.attempts.delete(key); }
}
