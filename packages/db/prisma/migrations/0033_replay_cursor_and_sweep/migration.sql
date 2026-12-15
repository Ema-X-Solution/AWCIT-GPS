-- A replay cursor on (serverTime, positionId), not on wall-clock time alone.
--
-- `last_to` says how far the clock had got when a run finished. That is not the same as "every row
-- Traccar holds up to that instant has been read": Traccar commits positions in its own order, so a
-- row with an earlier serverTime can become visible after a later one, and a cursor on time alone
-- walks past it. The pair below is the identity of the last row actually processed, so the next run
-- can resume exactly after it and the overlap window re-reads only what came before it.
--
-- serverTime is Traccar's own commit time in UTC, which is what makes a device that uploads ten days
-- late visible now rather than ten days ago. positionId breaks ties between rows committed in the
-- same millisecond, which is the case a timestamp alone cannot order.
ALTER TABLE device_replay_state ADD COLUMN IF NOT EXISTS cursor_server_time timestamptz(3);
ALTER TABLE device_replay_state ADD COLUMN IF NOT EXISTS cursor_position_id bigint;

COMMENT ON COLUMN device_replay_state.cursor_server_time IS
  'serverTime of the last Traccar position this device processed; the periodic replay resumes after it.';
COMMENT ON COLUMN device_replay_state.cursor_position_id IS
  'Traccar position id of that row, which orders two rows committed in the same millisecond.';
