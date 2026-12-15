// The resolve phase, kept out of the command so a test can run the exact statements against a work
// table it built by hand. Nothing here computes an identity: it decides, for the targets a work list
// already holds, which rows may be written.

/**
 * A row's content as a value that can be compared later. The write phase refuses a row whose content
 * changed after the snapshot: its fingerprint would no longer describe what is stored.
 */
export const CONTENT_HASH = (alias) =>
  `md5(${alias}.lat::text || '|' || ${alias}.lon::text || '|' || ${alias}.speed_kmh::text
       || '|' || coalesce(${alias}.attributes::text, ''))`;

/**
 * Mark every row in a work list with what will happen to it.
 *
 *   none      no target: the row is not convertible.
 *   convert   a target, and no one else claims it.
 *   done      a row exists at that instant but its stored value is no longer the snapshot, so an
 *             earlier segment of this run already wrote it. Not a conflict with itself.
 *   missing   no row at that instant at all: the snapshot describes something that is gone.
 *   changed   the row's content moved under the snapshot. It is never written over.
 *   conflict  the target is already held at that instant, or another row in this run claims it.
 *             Every party to a conflict is marked, whichever batch it was in.
 *
 * @param {object} prisma  a client with $executeRawUnsafe
 * @param {string} work    work table name
 * @param {string} runId   run to resolve
 * @param {(alias: string) => string} contentHash  the content-hash expression for a table alias
 */
export async function resolveVerdicts(prisma, work, runId, contentHash) {
  await prisma.$executeRawUnsafe(
    `UPDATE ${work} SET verdict = CASE WHEN target IS NULL THEN 'none' ELSE 'convert' END WHERE run_id = $1`,
    runId,
  );
  await prisma.$executeRawUnsafe(
    `UPDATE ${work} w SET verdict = 'missing'
      WHERE w.run_id = $1 AND w.verdict = 'convert'
        AND NOT EXISTS (SELECT 1 FROM positions p WHERE p.device_id = w.device_id AND p.ts = w.ts)`,
    runId,
  );
  await prisma.$executeRawUnsafe(
    `UPDATE ${work} w SET verdict = 'done'
      WHERE w.run_id = $1 AND w.verdict = 'convert'
        AND NOT EXISTS (SELECT 1 FROM positions p
                         WHERE p.device_id = w.device_id AND p.ts = w.ts
                           AND p.fingerprint IS NOT DISTINCT FROM w.fingerprint)`,
    runId,
  );
  await prisma.$executeRawUnsafe(
    `UPDATE ${work} w SET verdict = 'changed'
      WHERE w.run_id = $1 AND w.verdict = 'convert'
        AND NOT EXISTS (SELECT 1 FROM positions p
                         WHERE p.device_id = w.device_id AND p.ts = w.ts
                           AND p.fingerprint IS NOT DISTINCT FROM w.fingerprint
                           AND ${contentHash('p')} IS NOT DISTINCT FROM w.content_hash)`,
    runId,
  );
  await prisma.$executeRawUnsafe(
    `UPDATE ${work} w SET verdict = 'conflict'
      WHERE w.run_id = $1 AND w.target IS NOT NULL AND w.verdict = 'convert' AND (
        EXISTS (SELECT 1 FROM ${work} o
                 WHERE o.run_id = w.run_id AND o.id <> w.id AND o.device_id = w.device_id
                   AND o.ts = w.ts AND o.target = w.target)
        OR EXISTS (SELECT 1 FROM positions p
                    WHERE p.device_id = w.device_id AND p.ts = w.ts AND p.fingerprint = w.target
                      AND p.fingerprint IS DISTINCT FROM w.fingerprint))`,
    runId,
  );
  const rows = await prisma.$queryRawUnsafe(
    `SELECT device_id, ts, target, count(*)::int AS parties FROM ${work}
      WHERE run_id = $1 AND verdict = 'conflict' GROUP BY 1, 2, 3 ORDER BY 4 DESC`,
    runId,
  );
  return rows.map((r) => ({ deviceId: r.device_id, ts: r.ts, target: r.target, parties: Number(r.parties) }));
}
