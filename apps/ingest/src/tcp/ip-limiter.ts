/** Counts open connections per IP so one address cannot exhaust the server, and caps the total. */
export class IpLimiter {
  private readonly counts = new Map<string, number>();
  private total = 0;

  constructor(private readonly max: number, private readonly maxTotal: number = Number.POSITIVE_INFINITY) {}

  tryAcquire(ip: string): boolean {
    if (this.total >= this.maxTotal) return false;
    const n = this.counts.get(ip) ?? 0;
    if (n >= this.max) return false;
    this.counts.set(ip, n + 1);
    this.total += 1;
    return true;
  }

  release(ip: string): void {
    const n = (this.counts.get(ip) ?? 1) - 1;
    if (n <= 0) this.counts.delete(ip); else this.counts.set(ip, n);
    this.total = Math.max(0, this.total - 1);
  }

  /** Open connections across every address. */
  open(): number { return this.total; }
}
