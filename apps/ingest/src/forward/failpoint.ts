/**
 * A place the recovery path can be stopped on purpose, for testing what happens when it is.
 *
 * Off unless FAULT_POINT names it, so production never trips it. The four points are the four moments
 * a process can die in the middle of recovery, and each has a different consequence: a chunk read but
 * not written, records written but the checkpoint not, a clean gap between chunks, and the final
 * checkpoint of a finished pass.
 */
export type FaultPoint =
  | 'during-chunk'
  | 'after-inserts-before-checkpoint'
  | 'between-chunks'
  | 'during-final-checkpoint';

export function tripFault(point: FaultPoint): void {
  if (process.env.FAULT_POINT === point) {
    // A hard stop, like the process being killed: no cleanup, no flush, nothing else runs.
    process.stderr.write(`FAULT_POINT=${point}: stopping the recovery here on purpose\n`);
    process.exit(137);
  }
}
