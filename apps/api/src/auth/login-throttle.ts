/**
 * Failed logins per key (address + email) inside a window. The api sits behind one proxy, so the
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

  /** Records one failed attempt. */
  fail(key: string, now: number = Date.now()): void {
    this.attempts.set(key, [...(this.attempts.get(key) ?? []), now]);
  }

  /** A successful login clears the key, so the limit only counts failures. */
  clear(key: string): void { this.attempts.delete(key); }
}
