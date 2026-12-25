// A small, disposable fleet built for one comparison run.
//
// The load dataset's devices share vehicles ten to a vehicle, which makes a per-vehicle trip or alert
// ambiguous. These devices get one vehicle each and their own Traccar ids, so every identity in the
// comparison belongs to exactly one device. Everything is deleted afterwards.
//
// Positions go straight into Traccar's own store, which is what the replay reads. That makes the
// scenario deterministic (an exact speed profile at exact instants) at the cost of not exercising the
// protocol; the protocol run is a separate acceptance step.
import { psql, rows, sqlLiteral } from './arms.mjs';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';

const KNOTS = 1.852;

export const createScenarioDevices = ({ db, traccarDb, imeis, speedLimitKmh, name }) => {
  assertTestDatabaseUrl(db, 'loadtest database');
  const created = [];
  for (const [i, imei] of imeis.entries()) {
    const traccarId = Number(
      psql(
        traccarDb,
        `INSERT INTO tc_devices (name, uniqueid, status, lastupdate, attributes, disabled, phone, model, contact)
         VALUES ('${imei}', '${imei}', 'offline', now(), '{}', false, '', '', '') RETURNING id`,
      ),
    );
    const vehicleId = psql(
      db,
      `INSERT INTO vehicles (name, speed_limit_kmh) VALUES ('${name} ${i + 1}', ${speedLimitKmh}) RETURNING id`,
    );
    psql(
      db,
      `INSERT INTO devices (imei, vehicle_id, traccar_device_id, enabled)
       VALUES ('${imei}', '${vehicleId}', ${traccarId}, true)`,
    );
    created.push({ imei, traccarDeviceId: traccarId, vehicleId });
  }
  return created;
};

/**
 * One device's positions, exactly as given: `points` is [{ ts: Date, kmh }]. The route moves a little
 * so consecutive positions are not identical, and speed is converted the way Traccar stores it.
 */
export const insertPositions = ({ traccarDb, traccarDeviceId, points }) => {
  const values = points.map((p, i) => {
    const ts = p.ts.toISOString().replace('T', ' ').replace('Z', '');
    const lat = 24.7136 + i * 0.0001;
    const lon = 46.6753 + i * 0.0001;
    return `(${traccarDeviceId}, 'teltonika', '${ts}', '${ts}', '${ts}', true, ${lat}, ${lon}, 10, ${(
      p.kmh / KNOTS
    ).toFixed(6)}, 48, '{"sat":9,"ignition":true,"power":12.4,"battery":4.1,"io113":85,"motion":true}')`;
  });
  psql(
    traccarDb,
    `INSERT INTO tc_positions (deviceid, protocol, servertime, devicetime, fixtime, valid, latitude, longitude,
       altitude, speed, course, attributes) VALUES ${values.join(',')}`,
  );
};

export const destroyScenario = ({ db, traccarDb, devices }) => {
  // It deletes devices/vehicles/positions: only a local _test database for our side.
  // (Traccar's own store is scoped by device id and is the gateway's disposable data.)
  assertTestDatabaseUrl(db, 'loadtest database');
  const imeis = devices.map((d) => d.imei);
  const vehicles = devices.map((d) => d.vehicleId);
  psql(traccarDb, `DELETE FROM tc_positions WHERE deviceid IN (${devices.map((d) => d.traccarDeviceId).join(',')})`);
  psql(traccarDb, `DELETE FROM tc_devices WHERE uniqueid IN (${sqlLiteral(imeis)})`);
  psql(db, `DELETE FROM devices WHERE imei IN (${sqlLiteral(imeis)})`);
  psql(db, `DELETE FROM vehicles WHERE id IN (${sqlLiteral(vehicles)})`);
};

export const scenarioReport = (db, devices) => {
  const list = sqlLiteral(devices.map((d) => d.imei));
  return {
    positions: Number(
      psql(db, `SELECT count(*) FROM positions p JOIN devices d ON d.id = p.device_id WHERE d.imei IN (${list})`),
    ),
    trips: Number(
      psql(
        db,
        `SELECT count(*) FROM trips t JOIN devices d ON d.vehicle_id = t.vehicle_id WHERE d.imei IN (${list})`,
      ),
    ),
    alerts: Number(
      psql(
        db,
        `SELECT count(*) FROM alerts a JOIN devices d ON d.vehicle_id = a.vehicle_id WHERE d.imei IN (${list})`,
      ),
    ),
    perDevice: rows(
      db,
      `SELECT d.imei, count(p.id) FROM devices d LEFT JOIN positions p ON p.device_id = d.id
        WHERE d.imei IN (${list}) GROUP BY 1 ORDER BY 1`,
    ).map(([imei, n]) => ({ imei, positions: Number(n) })),
  };
};
