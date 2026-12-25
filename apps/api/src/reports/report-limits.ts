import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * The bounds one report generation lives inside.
 *
 * The period was already capped (370 days), but the vehicle list was not, nothing stopped one
 * account asking for heavy reports back to back, and the log kept every generated file for 30 days
 * with only a per-file ceiling - so the table could grow without bound inside that window. These
 * are the three missing bounds, each overridable by the deployment that knows its fleet's size.
 */
const int = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
};

/** The most vehicles one report (or one saved row) may name. */
export const MAX_REPORT_VEHICLES = int('REPORT_MAX_VEHICLES', 500);
/** Generations one account may start per minute. */
export const REPORT_GENERATE_PER_MINUTE = int('REPORT_GENERATE_PER_MINUTE', 10);
/** Generations one account may have running at once; a report is the heaviest read in the api. */
export const REPORT_GENERATE_CONCURRENT = int('REPORT_GENERATE_CONCURRENT', 2);
/** Stored report files one account may hold in the log, in bytes. Oldest files are cleared first. */
export const REPORT_LOG_QUOTA_BYTES = int('REPORT_LOG_QUOTA_BYTES', 200 * 1024 * 1024);
/** Stored report files the whole log may hold, in bytes, whoever generated them. */
export const REPORT_LOG_GLOBAL_QUOTA_BYTES = int('REPORT_LOG_GLOBAL_QUOTA_BYTES', 2 * 1024 * 1024 * 1024);

const WINDOW_MS = 60_000;

/**
 * A per-account generation limiter: a sliding minute plus a concurrency cap.
 *
 * In memory, like the sign-in throttle: a restart forgets the minute, which is acceptable for a
 * load bound (it is not an account lock), and each api slot limits its own share. `take` answers
 * with the release function, or refuses with 429 and how long to wait.
 */
export class ReportGenerationLimiter {
  private readonly starts = new Map<string, number[]>();
  private readonly running = new Map<string, number>();

  constructor(
    private readonly perMinute: number = REPORT_GENERATE_PER_MINUTE,
    private readonly concurrent: number = REPORT_GENERATE_CONCURRENT,
  ) {}

  take(accountId: string, now: number = Date.now()): () => void {
    const recent = (this.starts.get(accountId) ?? []).filter((at) => now - at < WINDOW_MS);
    if (recent.length >= this.perMinute) {
      const waitSeconds = Math.max(1, Math.ceil((WINDOW_MS - (now - recent[0])) / 1000));
      throw new HttpException(
        `too many reports generated; try again in ${waitSeconds} seconds`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if ((this.running.get(accountId) ?? 0) >= this.concurrent) {
      throw new HttpException('a report is already being generated for this account', HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.starts.set(accountId, recent);
    this.running.set(accountId, (this.running.get(accountId) ?? 0) + 1);
    // Bound the map the way the sign-in throttle bounds its own: an account with no recent start
    // and nothing running is forgotten on the next take that notices it.
    if (this.starts.size > 10_000) {
      for (const [id, times] of this.starts) {
        if (id !== accountId && times.every((at) => now - at >= WINDOW_MS) && !this.running.get(id)) {
          this.starts.delete(id);
        }
      }
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.running.get(accountId) ?? 1) - 1;
      if (left <= 0) this.running.delete(accountId);
      else this.running.set(accountId, left);
    };
  }
}
