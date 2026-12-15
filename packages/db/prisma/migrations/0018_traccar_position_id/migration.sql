-- The position id Traccar stored, for the replay path.
--
-- The forwarder sends no message id, so a record's identity is its content, and that identity is the
-- primary key of this table (migration 0017, feat/position-identity). This column is the *second*
-- key: a replayed record is recognised by Traccar's own id even when Traccar recomputes an attribute
-- on read and the content hash moves.
--
-- NULL for every position written by the device socket, and NULLs never conflict, so that path is
-- unaffected. The index includes "ts" because PostgreSQL requires a unique index on a partitioned
-- table to contain the partition key.
ALTER TABLE "positions" ADD COLUMN "traccar_position_id" BIGINT;

CREATE UNIQUE INDEX "positions_traccar_position_id_ts_key" ON "positions"("traccar_position_id", "ts");
