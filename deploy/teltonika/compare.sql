-- The before/after snapshot for the Teltonika move (docs/TELTONIKA-VIA-TRACCAR.md).
--
-- Run it twice with the SAME window: once before the cutover and once after it. Comparing a day with
-- an hour, or a working day with a weekend, tells you nothing about the path.
--
--   psql "$DATABASE_URL" -At -f deploy/teltonika/compare.sql > /root/teltonika-compare-before.json
--   psql "$DATABASE_URL" -At -f deploy/teltonika/compare.sql > /root/teltonika-compare-after.json
--
-- The window is the last 24 hours: change `interval '24 hours'` in the two places below (positions and
-- trips/alerts) and keep it the same in both runs. One JSON object per vehicle per line, so the two
-- files diff cleanly.
--
-- The two IMEIs are the production FMC920 cars (route=direct until the move). Add or replace them in
-- the list below if the fleet changes; the query does not read a hard-coded vehicle name.
with dev as (
  select d.id, d.imei, d.vehicle_id, d.route
  from devices d
  where d.imei in ('864022087507553', '862129085093692')
),
win as (
  select p.*, d.imei, d.vehicle_id, d.route
  from positions p
  join dev d on d.id = p.device_id
  where p.ts > now() - interval '24 hours'
),
gaps as (
  select imei,
         max(extract(epoch from (ts - prev))::int) as max_gap_seconds,
         percentile_cont(0.5) within group (order by extract(epoch from (ts - prev))) as p50_gap_seconds,
         percentile_cont(0.95) within group (order by extract(epoch from (ts - prev))) as p95_gap_seconds
  from (select imei, ts, lag(ts) over (partition by imei order by ts) as prev from win) g
  where prev is not null
  group by imei
),
ignition as (
  -- Engine on/off transitions: the number of times the stored ignition flag changed. A decoder that
  -- stopped reading IO 239 shows up here as zero, long before anybody looks at a vehicle card.
  select imei, count(*) as transitions
  from (
    select imei,
           (attributes ->> 'ignition')::boolean as now_ign,
           lag((attributes ->> 'ignition')::boolean) over (partition by imei order by ts) as prev_ign
    from win
    where attributes ? 'ignition'
  ) s
  where now_ign is distinct from prev_ign
  group by imei
),
dupes as (
  select imei, count(*) as duplicate_timestamps
  from (select imei, ts from win group by imei, ts having count(*) > 1) d
  group by imei
),
trips as (
  select d.imei,
         count(t.id) as trips,
         coalesce(round(sum(t.distance_m))::bigint, 0) as trip_distance_m
  from dev d
  left join trips t on t.vehicle_id = d.vehicle_id and t.started_at > now() - interval '24 hours'
  group by d.imei
),
alerts as (
  select d.imei,
         count(a.id) as alerts,
         count(a.id) filter (where a.type = 'overspeed') as overspeed_alerts,
         count(a.id) filter (where a.type = 'geofence_enter') as geofence_enter_alerts,
         count(a.id) filter (where a.type = 'geofence_exit') as geofence_exit_alerts
  from dev d
  left join alerts a on a.vehicle_id = d.vehicle_id and a.occurred_at > now() - interval '24 hours'
  group by d.imei
)
select json_build_object(
  'imei', d.imei,
  'route', d.route,
  'window', '24 hours',
  'positions', (select count(*) from win w where w.imei = d.imei),
  'last_position', (select max(w.ts) from win w where w.imei = d.imei),
  'seconds_since_last', (
    select extract(epoch from (now() - max(w.ts)))::int from win w where w.imei = d.imei
  ),
  'speed_max_kmh', (select round(max(w.speed_kmh)::numeric, 1) from win w where w.imei = d.imei),
  'speed_avg_kmh', (select round(avg(w.speed_kmh)::numeric, 1) from win w where w.imei = d.imei),
  'gps_valid_ratio', (select round(avg(w.gps_valid::int)::numeric, 3) from win w where w.imei = d.imei),
  'satellites_reported', (select count(*) from win w where w.imei = d.imei and w.satellites is not null),
  'ignition_transitions', coalesce((select i.transitions from ignition i where i.imei = d.imei), 0),
  'rows_with_external_voltage', (select count(*) from win w where w.imei = d.imei and w.attributes ? 'externalVoltageMv'),
  'rows_with_battery_voltage', (select count(*) from win w where w.imei = d.imei and w.attributes ? 'batteryVoltageMv'),
  'rows_with_battery_level', (select count(*) from win w where w.imei = d.imei and w.attributes ? 'batteryLevelPct'),
  -- The socket decoder writes IO 16 as totalOdometerM, the forward path writes Traccar's odometer as
  -- odometerM. Both are counted here so a move that changes which key carries the mileage is visible.
  'rows_with_odometer', (select count(*) from win w where w.imei = d.imei and (w.attributes ? 'totalOdometerM' or w.attributes ? 'odometerM')),
  'duplicate_timestamps', coalesce((select dp.duplicate_timestamps from dupes dp where dp.imei = d.imei), 0),
  'max_gap_seconds', coalesce((select g.max_gap_seconds from gaps g where g.imei = d.imei), 0),
  'p50_gap_seconds', coalesce((select round(g.p50_gap_seconds::numeric, 1) from gaps g where g.imei = d.imei), 0),
  'p95_gap_seconds', coalesce((select round(g.p95_gap_seconds::numeric, 1) from gaps g where g.imei = d.imei), 0),
  'record_sources', (select json_object_agg(coalesce(w.record_source, 'unknown'), c) from (
      select record_source, count(*) c from win w where w.imei = d.imei group by 1
    ) w),
  'trips', coalesce((select t.trips from trips t where t.imei = d.imei), 0),
  'trip_distance_m', coalesce((select t.trip_distance_m from trips t where t.imei = d.imei), 0),
  'alerts', coalesce((select a.alerts from alerts a where a.imei = d.imei), 0),
  'overspeed_alerts', coalesce((select a.overspeed_alerts from alerts a where a.imei = d.imei), 0),
  'geofence_enter_alerts', coalesce((select a.geofence_enter_alerts from alerts a where a.imei = d.imei), 0),
  'geofence_exit_alerts', coalesce((select a.geofence_exit_alerts from alerts a where a.imei = d.imei), 0)
) as snapshot
from dev d
order by d.imei;
