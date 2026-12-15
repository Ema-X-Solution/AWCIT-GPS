import { DeviceLinker, LinkSummary } from './device-linker.service';
import { randomUUID } from 'node:crypto';
import { ReplayService, ReplaySummary } from './replay.service';

/**
 * The two loops the backfill command runs, kept out of the command so they can be tested as they are
 * actually used.
 *
 * A test that drives the linker's service directly proves the service works and says nothing about
 * the command: the starvation bug lived in this loop, not in the linker.
 */

/** How many link passes one command may make before it gives up. */
const MAX_LINK_PASSES = 200;
/** How many recovery passes one command may make before it reports what is left as pending. */
const MAX_REPLAY_PASSES = 50;

export interface LinkTotals {
  passes: number;
  /** The largest queue the command saw: devices still without a Traccar id. */
  queue: number;
  /** Distinct devices the command tried, counted across passes. */
  attempted: number;
  linked: number;
  foundInDirectory: number;
  created: number;
  mappingUnresolved: number;
  failed: number;
  /** Devices left alone because Traccar's device table could not be read; a subset of `failed`. */
  directoryUnavailable: number;
}

/**
 * Links every device that can be linked, without letting an unlinkable one end the run.
 *
 * `remaining` is the whole queue, not the batch in front of it: a pass that links nothing only ends
 * the run once every device still waiting has been tried since the last success.
 */
export async function linkAll(linker: DeviceLinker, maxPasses = MAX_LINK_PASSES): Promise<LinkTotals> {
  const attempted = new Set<string>();
  const totals: LinkTotals = {
    passes: 0,
    queue: 0,
    attempted: 0,
    linked: 0,
    foundInDirectory: 0,
    created: 0,
    mappingUnresolved: 0,
    failed: 0,
    directoryUnavailable: 0,
  };
  let attemptedSinceLink = 0;
  for (let pass = 0; pass < maxPasses; pass++) {
    const summary: LinkSummary = await linker.run();
    totals.passes++;
    totals.queue = Math.max(totals.queue, summary.remaining);
    totals.linked += summary.linked;
    totals.foundInDirectory += summary.foundInDirectory;
    totals.created += summary.created;
    totals.mappingUnresolved += summary.mappingUnresolved;
    totals.failed += summary.failed;
    totals.directoryUnavailable += summary.directoryUnavailable;
    for (const id of summary.attemptedIds) attempted.add(id);
    totals.attempted = attempted.size;

    if (summary.remaining === 0) break;
    attemptedSinceLink = summary.linked > 0 ? 0 : attemptedSinceLink + summary.attempted;
    // Everything still waiting has been tried since the last success: nothing is linkable right now.
    if (summary.linked === 0 && attemptedSinceLink >= summary.remaining) break;
  }
  return totals;
}

export interface ReplayTotals extends ReplaySummary {
  passes: number;
}

/**
 * Recovers a window in passes until nothing is pending.
 *
 * Each pass records what it finished, so a pass stopped by the record budget leaves the next one
 * starting where it stopped instead of at the front of the fleet.
 */
export async function replayAll(
  service: ReplayService,
  from: Date,
  to: Date,
  maxPasses = MAX_REPLAY_PASSES,
): Promise<ReplayTotals> {
  const first = await service.run({ from, to, progress: 'backfill', advanceCursor: true });
  const attempted = new Set<string>(first.attemptedIds);
  const totals: ReplayTotals = { ...first, passes: 1, attempted: attempted.size, attemptedIds: [...attempted] };
  let pending = first.pending;
  while (pending > 0 && totals.passes < maxPasses) {
    const next = await service.run({ from, to, progress: 'backfill', advanceCursor: true });
    totals.passes++;
    totals.chunks += next.chunks;
    totals.read += next.read;
    totals.submitted += next.submitted;
    totals.stored += next.stored;
    totals.duplicate += next.duplicate;
    totals.rejected += next.rejected;
    totals.unreadable += next.unreadable;
    totals.unaccounted += next.unaccounted;
    totals.failed += next.failed;
    for (const id of next.attemptedIds) attempted.add(id);
    totals.attempted = attempted.size;
    totals.attemptedIds = [...attempted];
    totals.eligible = next.eligible;
    totals.completed = next.completed;
    totals.pending = next.pending;
    totals.budgetExhausted = next.budgetExhausted;
    pending = next.pending;
    // A pass that added nothing at all means the rest cannot progress right now.
    if (next.stored === 0 && next.duplicate === 0) break;
  }
  return totals;
}

/**
 * Re-verifies a range and fixes what is missing, whatever any saved progress says.
 *
 * This is the third operation, and it exists because a checkpoint can only ever tell you where a
 * previous run got to - never that the rows behind it are all still there. Repair reads the whole
 * range for every device, writes what is absent, and touches neither the periodic cursor nor the
 * backfill's own progress. Running it twice must insert nothing the second time.
 */
export async function repairAll(
  service: ReplayService,
  from: Date,
  to: Date,
  maxPasses = MAX_REPLAY_PASSES,
): Promise<ReplayTotals> {
  // One session for this whole repair. Its passes resume each other's position so a record budget
  // continues at the next device; any other repair invocation gets its own session and therefore
  // re-verifies the range from the start, which is the only way a second repair can find damage the
  // first one left behind.
  const repairSession = randomUUID();
  const first = await service.run({ from, to, progress: 'repair', repairSession });
  const attempted = new Set<string>(first.attemptedIds);
  const totals: ReplayTotals = { ...first, passes: 1, attempted: attempted.size, attemptedIds: [...attempted] };
  let pending = first.pending;
  while (pending > 0 && totals.passes < maxPasses) {
    const next = await service.run({ from, to, progress: 'repair', repairSession });
    totals.passes++;
    totals.chunks += next.chunks;
    totals.read += next.read;
    totals.submitted += next.submitted;
    totals.stored += next.stored;
    totals.duplicate += next.duplicate;
    totals.rejected += next.rejected;
    totals.unreadable += next.unreadable;
    totals.unaccounted += next.unaccounted;
    totals.failed += next.failed;
    for (const id of next.attemptedIds) attempted.add(id);
    totals.attempted = attempted.size;
    totals.attemptedIds = [...attempted];
    totals.eligible = next.eligible;
    totals.completed = next.completed;
    totals.pending = next.pending;
    totals.budgetExhausted = next.budgetExhausted;
    pending = next.pending;
    if (next.read === 0) break;
  }
  return totals;
}
