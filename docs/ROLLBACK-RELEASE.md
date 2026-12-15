# Which release is safe to roll back to

The previous release (c5089f1) does not know the `unverified:v1:` identity or the seven-decimal
precision. It is not a safe rollback target once the restore pass has run, and this was measured, not
argued: `scripts/db/namespace-rollback-proof.mjs` runs that release's own built application against a
database holding an unverified row and reports what the database ends up with.

Measured with c5089f1 against a database holding one unverified row and sending the record it
describes (local PostgreSQL, contract and expand schemas):

| Case | Expand key (device, ts) | Contract key (device, ts, fingerprint) |
| --- | --- | --- |
| same device time (a resend) | not stored again; only the unverified row remains | stored twice: one unverified row, one verified row |
| device time differs by 5 s, fix time and content unchanged | **the arriving record is dropped**: the release reports it as a duplicate and nothing records it | stored; two rows at the instant, which is correct because they are two identities |

So on the expand key, rolling back to a release that predates the namespace loses records that arrive
for an instant where an unverified identity already exists. On the contract key it duplicates instead
of losing.

## The rollback release

A rollback target has to be a build that contains all of:

1. the seven-decimal `positionFingerprint` (`packages/core/src/position-identity.ts`), so a rewritten
   row is recognised as itself;
2. the `unverified:v1:` helpers and the writer rules that use them: never create one, treat one as a
   duplicate only when the arriving record's own hash equals the row's body, otherwise keep the record;
3. `device_time` in the Prisma schema (migration 0026), so a build can read and write it;
4. nothing beyond the migrations the database actually has applied.

Any commit from `fa76aba` onward satisfies 1-3. That is the rollback target; c5089f1 is not.

The build named as the rollback target is **3edcaea**: its own worktree, its own `npm ci` (722 packages),
its own generated Prisma client, built from a clean checkout of that commit. Measured with that build
against a database holding an unverified row:

| Case | Expand key | Contract key |
| --- | --- | --- |
| exact resend, same device time | not stored again (correct: it is the same record) | not stored again (correct) |
| device time differs by 5 s, rest identical | not stored: the key cannot hold two rows at one instant | stored, two rows at the instant (correct) |

So on the contract key the rollback build recognises an unverified row instead of losing or duplicating
it. On the expand key it behaves exactly like the old release, because the limitation is the key.

## The expand key cannot hold two identities at one instant, in any release

Measured with this branch's own build against the expand key: a record whose device time differs from
the unverified row already stored at that instant is reported as a duplicate and not stored, exactly as
with c5089f1. The writer decides to keep the record, and the primary key then refuses it, because on the
expand key there is only one row per instant. The namespace does not remove that limitation; only 0025
does, by putting the fingerprint in the key.

The deployment consequence is blunt: between the restore pass and 0025, an instant that holds an
unverified identity can still swallow a distinct record that arrives for it. Finish 0025 in the same
window as the pass, and do not leave a database in the post-pass, pre-0025 state serving traffic.

## What still has to be done before a rollback is allowed

- Build the rollback release from a named commit and run
  `scripts/db/namespace-rollback-proof.mjs --prebuilt <that build>` against a copy of the database in
  its post-pass state. The expected answer is "duplicate 1, stored 0" for a resend and "stored 1" for a
  record whose device time differs: recognised, not lost.
- Check `scripts/db/identity-report.mjs --expect-unverified <n>` before and after the rollback build
  starts serving: the count must not move.
- If the database is still on the expand key, run `refingerprint.mjs --rollback <run>` first, or finish
  0025, before the old release can serve traffic at all.
