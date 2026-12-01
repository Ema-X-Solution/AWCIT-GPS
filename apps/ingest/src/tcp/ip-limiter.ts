/** Counts open connections per IP so one address cannot exhaust the server. */
export class IpLimiter {
  private readonly counts = new Map<string, number>();
  constructor(private readonly max: number) {}

  tryAcquire(ip: string): boolean {
    const n = this.counts.get(ip) ?? 0;
    if (n >= this.max) return false;
    this.counts.set(ip, n + 1);
    return true;
  }

  release(ip: string): void {
    const n = (this.counts.get(ip) ?? 1) - 1;
    if (n <= 0) this.counts.delete(ip); else this.counts.set(ip, n);
  }
}
