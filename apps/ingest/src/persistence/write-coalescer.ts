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
import { isTransientStoreError } from './store-retry';

export interface CoalescerOptions {
  /** How long a batch may wait for company before it is written on its own. */
  windowMs: number;
  /** The batch size that flushes immediately. */
  maxBatch: number;
  /**
   * How many records may wait for a flush. A queue with no ceiling is a memory leak with a schedule:
   * when the database is slower than the forwarder, the honest answer is to refuse the request so
   * Traccar keeps the record, not to hold it in this process until the heap runs out.
   */
  maxQueue?: number;
  /**
   * How many flushes may run at once. One by default: each flush holds a database connection for its
   * whole transaction, so overlapping flushes multiply exactly the resource the coalescer exists to
   * spare.
   */
  maxConcurrent?: number;
  /**
   * Whether a batch that failed should be written record by record, so one record the database
   * refuses cannot keep failing the healthy records that shared its window. Never applied to a pool
   * failure: retrying that one at a time would multiply the work that is already too slow.
   */
  isolateOnError?: boolean;
  /** Injected so the measurements are testable. */
  now?: () => number;
  /** Where an isolated failure is reported; the batch error itself is the reason. */
  log?: (message: string, err: unknown) => void;
  /** Injected so tests do not depend on real time. */
  setTimeout?: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
}

interface Waiting<T, R> {
  item: T;
  enqueuedAt: number;
  resolve: (value: R) => void;
  reject: (reason: unknown) => void;
}

export interface CoalescerStats {
  /** Total time records spent waiting for a flush, in milliseconds, across every record. */
  queueWaitMs: number;
  /** Total time spent inside the flush function, in milliseconds. */
  flushMs: number;
  flushes: number;
  records: number;
  /** Records waiting right now. */
  pending: number;
  /** Records refused because the queue was full. */
  refused: number;
}

export class WriteCoalescer<T, R> {
  private readonly waiting: Array<Waiting<T, R>> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = 0;
  private readonly totals = { queueWaitMs: 0, flushMs: 0, flushes: 0, records: 0, refused: 0 };
  private readonly setTimeoutImpl: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutImpl: (timer: ReturnType<typeof setTimeout>) => void;
  private readonly now: () => number;
  private readonly log?: (message: string, err: unknown) => void;

  constructor(
    private readonly flush: (items: T[]) => Promise<R[]>,
    private readonly options: CoalescerOptions,
  ) {
    this.setTimeoutImpl = options.setTimeout ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimeoutImpl = options.clearTimeout ?? ((timer) => clearTimeout(timer));
    this.now = options.now ?? Date.now;
    this.log = options.log;
  }

  /** How many records are waiting for the next flush. */
  pending(): number {
    return this.waiting.length;
  }

  /**
   * Writes a failed batch's records one at a time, so the record the database refuses is the only one
   * refused.
   *
   * The order is the batch's own order, so a device's records are still attempted in the sequence they
   * were handed over. A record that fails here fails alone and is refused with its own error; the rest
   * are stored as they would have been.
   */
  private async isolate(batch: Array<Waiting<T, R>>, batchError: unknown): Promise<void> {
    for (const w of batch) {
      try {
        const results = await this.flush([w.item]);
        if (results.length !== 1) throw new Error(`write coalescer: 1 record flushed but ${results.length} outcomes returned`);
        w.resolve(results[0]);
      } catch (err) {
        w.reject(err);
      }
    }
    this.log?.('isolated a failed batch', batchError);
  }

  /** What the listener exposes on `/metrics`, so lag is a number rather than an impression. */
  stats(): CoalescerStats {
    return { ...this.totals, pending: this.waiting.length };
  }

  enqueue(item: T): Promise<R> {
    const maxQueue = this.options.maxQueue ?? Number.POSITIVE_INFINITY;
    if (this.waiting.length >= maxQueue) {
      this.totals.refused += 1;
      return Promise.reject(new Error(`write coalescer: queue is full (${this.waiting.length} records waiting)`));
    }
    return new Promise<R>((resolve, reject) => {
      this.waiting.push({ item, enqueuedAt: this.now(), resolve, reject });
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
    const maxConcurrent = this.options.maxConcurrent ?? 1;
    if (this.running >= maxConcurrent) return;
    if (this.timer !== null) {
      this.clearTimeoutImpl(this.timer);
      this.timer = null;
    }
    const batch = this.waiting.splice(0, this.waiting.length);
    if (batch.length === 0) return;
    this.running += 1;
    const flushStarted = this.now();
    try {
      const results = await this.flush(batch.map((w) => w.item));
      if (results.length !== batch.length) {
        // A flush that answers a different number of outcomes than it was given cannot be mapped back
        // to callers; resolving anyway would hand one caller another's result.
        throw new Error(`write coalescer: ${batch.length} records flushed but ${results.length} outcomes returned`);
      }
      batch.forEach((w, index) => w.resolve(results[index]));
    } catch (err) {
      if (this.options.isolateOnError === true && batch.length > 1 && !isTransientStoreError(err)) {
        await this.isolate(batch, err);
      } else {
        batch.forEach((w) => w.reject(err));
      }
    } finally {
      this.totals.flushMs += this.now() - flushStarted;
      this.totals.flushes += 1;
      this.totals.records += batch.length;
      for (const w of batch) this.totals.queueWaitMs += Math.max(0, flushStarted - w.enqueuedAt);
      this.running -= 1;
      // Records that arrived while this flush ran belong to the next batch: start it now rather than
      // waiting for a window that has already been served.
      if (this.waiting.length > 0) void this.drain();
    }
  }
}
