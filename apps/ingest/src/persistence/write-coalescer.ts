/**
 * Writes the records of several requests in one transaction instead of one transaction per request.
 *
 * Measured on the lab round of 2026-12-18: Traccar sent 2,400 requests carrying 2,400 records - one
 * record per request - and the write path opened a transaction, a `touch` and three publish steps for
 * each one. A bulk insert over single-record batches is still a single-record insert, so the only way
 * the statement count falls is to write several requests' records together.
 *
 * The contract is what the forward listener needs to keep its answers honest:
 *
 *   - a caller gets the outcome of its own records, in its own position;
 *   - records from one device keep the order they were handed over;
 *   - a batch goes out when it is full, or when the window closes, whichever comes first;
 *   - a failed batch rejects every caller in it - the listener answers 503 and Traccar decides what
 *     to do next, rather than being told a record was stored when it was not.
 *
 * The window is the only latency this adds, and it is bounded by `windowMs`. It is deliberately not
 * an unbounded in-memory queue: a full batch flushes at once, so the batch size is the ceiling on how
 * many records can be waiting here.
 */
export interface CoalescerOptions {
  /** How long a batch may wait for company before it is written on its own. */
  windowMs: number;
  /** The batch size that flushes immediately. */
  maxBatch: number;
  /** Injected so tests do not depend on real time. */
  setTimeout?: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
}

interface Waiting<T, R> {
  item: T;
  resolve: (value: R) => void;
  reject: (reason: unknown) => void;
}

export class WriteCoalescer<T, R> {
  private readonly waiting: Array<Waiting<T, R>> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly setTimeoutImpl: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutImpl: (timer: ReturnType<typeof setTimeout>) => void;

  constructor(
    private readonly flush: (items: T[]) => Promise<R[]>,
    private readonly options: CoalescerOptions,
  ) {
    this.setTimeoutImpl = options.setTimeout ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimeoutImpl = options.clearTimeout ?? ((timer) => clearTimeout(timer));
  }

  /** How many records are waiting for the next flush. */
  pending(): number {
    return this.waiting.length;
  }

  enqueue(item: T): Promise<R> {
    return new Promise<R>((resolve, reject) => {
      this.waiting.push({ item, resolve, reject });
      if (this.waiting.length >= this.options.maxBatch) {
        void this.drain();
        return;
      }
      if (this.timer === null) {
        this.timer = this.setTimeoutImpl(() => {
          this.timer = null;
          void this.drain();
        }, this.options.windowMs);
      }
    });
  }

  /**
   * Writes what is waiting, and nothing else.
   *
   * The batch is taken off the queue before the write starts, so a record that arrives while this
   * flush is running belongs to the next batch and cannot be lost by a failure here.
   */
  private async drain(): Promise<void> {
    if (this.timer !== null) {
      this.clearTimeoutImpl(this.timer);
      this.timer = null;
    }
    const batch = this.waiting.splice(0, this.waiting.length);
    if (batch.length === 0) return;
    try {
      const results = await this.flush(batch.map((w) => w.item));
      if (results.length !== batch.length) {
        // A flush that answers a different number of outcomes than it was given cannot be mapped back
        // to callers; resolving anyway would hand one caller another's result.
        throw new Error(`write coalescer: ${batch.length} records flushed but ${results.length} outcomes returned`);
      }
      batch.forEach((w, index) => w.resolve(results[index]));
    } catch (err) {
      batch.forEach((w) => w.reject(err));
    }
  }
}
