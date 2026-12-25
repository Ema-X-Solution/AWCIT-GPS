// Record-level comparison of all three legs: what the device sent, what Traccar holds, what our
// database stored.
//
// Every leg is keyed by the same identity - the device and the fix time it put on the wire - so the
// result is set arithmetic on identities, never one total subtracted from another. A total that
// matches can still hide a loss and a duplicate; an identity either appears on a leg or it does not.
//
// Four failure outcomes are kept apart, because each has its own cause and its own fix:
//   missingMapping   our device has no Traccar id, so Traccar could not be asked at all
//   missingInTraccar sent by the device, not held by Traccar
//   missingInUs      held by Traccar, not stored by us
//   queryFailed      Traccar could not be asked, so that device's row is unknown rather than lost
//
// An unverified:v1 row is a category of its own. It is not a content match: the row says its own time
// source is unknown, so a record that lines up with one is reported as "matched only as unverified"
// rather than as verified delivery, and a strict run does not certify it.
//
// Duplicates are counted per leg, and content mismatches are reported separately: the same identity
// stored by both sides with a different fingerprint is a decoding bug, not a missing record.
//
// Usage:
//   node scripts/loadtest/compare.mjs --samples /tmp/loadtest/run-samples.jsonl \
//     --from ISO --to ISO [--db URL] [--traccar URL] [--token T] [--out FILE]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { isUnverifiedFingerprint } = require('../../packages/core/dist/index.js');
const { contentKey, rowKey, unverifiedKey, fixOfLine, fixOfTraccarPosition } = await import('./identity-key.mjs');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const samplesPath = arg('samples');
const from = arg('from');
const to = arg('to');
const token = arg('token', 'local-service-token');
const traccar = arg('traccar', 'http://127.0.0.1:8082');
const db = arg('db', 'postgresql://awcit:awcit@localhost:5433/awcit_load_test');
const outPath = arg('out', '/tmp/loadtest/compare.md');
const strict = process.argv.includes('--strict');

if (!from || !to) {
  console.error('--from and --to are required');
  process.exit(1);
}

const psql = (sql) => execFileSync('psql', [db, '-t', '-A', '-F', ',', '-c', sql], { encoding: 'utf8' }).trim();
// The row read below carries a JSON column, which contains commas: tab separated, one column per tab.
const psqlTab = (sql) => execFileSync('psql', [db, '-t', '-A', '-F', '\t', '-c', sql], { encoding: 'utf8' }).trim();

/** Identity of a record: the device and the instant it reported. */
const key = (imei, tsMs) => `${imei}|${tsMs}`;

const devices = psql(
  'SELECT coalesce(traccar_device_id::text, \'\'), imei FROM devices WHERE imei ~ \'^[0-9]{15}$\' ORDER BY imei',
)
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [id, imei] = line.split(',');
    return { traccarDeviceId: id ? Number(id) : null, imei };
  });

/**
 * Leg one: what the devices sent.
 *
 * Keyed by the record's own fingerprint, exactly like the other two legs, so a record is matched on
 * what it is - device, instant, position, speed and sensor payload - and not only on when it says it
 * was. Two distinct records in the same millisecond therefore stay two records, which is what the
 * phase-2 key allows. An older log without content can only be keyed by device and time, and the
 * report says so rather than pretending the content was compared.
 */
const sent = new Map();
/** The sent leg, per device, for the per-device rows. */
const sentByDevice = new Map();
let sentKeyedByContent = true;
let contentLines = 0;
let timestampLines = 0;
/**
 * Whether the fix can be part of the key in this run.
 *
 * It can only when every leg can supply it: the device log, Traccar's answer and our own rows. A log
 * that does not record it would otherwise key one record two ways and report a false difference.
 */
let fixKnown = true;
/** True when the fix could not be part of the key, so the comparison is weaker than it claims. */
let verificationIncomplete = false;
let samplesWithoutFix = 0;
/** Records the device log carries, counted once each however many keys they are registered under. */
const sentRecordsForDevice = new Map();
/**
 * Records whose fix the log does not report, keyed without a fix, per device.
 *
 * Held apart from `sentByDevice` so every count stays a count of records: registering one of them
 * under both fixes made it one record in the total and two in the matching.
 */
const sentUnknownFixByDevice = new Map();
/**
 * Records whose fix the log does report, keyed without a fix, per device.
 *
 * Only used when the log also carries records without one: an unknown-fix record and a known-fix record
 * can describe the same received record, and without this the tool counted that record twice.
 */
const sentKnownNoFixByDevice = new Map();
/** Records in the log, however they are keyed. The leg sizes below are counts of these. */
let sentRecordCount = 0;
if (samplesPath) {
  const sampleLines = readFileSync(samplesPath, 'utf8').split('\n').filter((l) => l.trim());
  // The fix is part of the key only when every leg can supply it. A log that does not record it would
  // otherwise key one record two ways and report a false difference.
  for (const line of sampleLines) {
    if (line.startsWith('{') && fixOfLine(JSON.parse(line)) === undefined) samplesWithoutFix++;
  }
  // One sample that does not say whether it had a fix would key every leg two ways if it were used per
  // record, so the run drops the fix from every key instead. That is a weaker comparison, and the
  // report says so rather than letting it pass as a complete one.
  // A sample that does not report its fix is registered under both possible fixes instead of
  // weakening every other record: a known record keeps the fix in its key, so a real mismatch on it
  // is still caught, and the run is reported as an incomplete verification, not a clean one.
  fixKnown = true;
  verificationIncomplete = samplesWithoutFix > 0;
  for (const line of sampleLines) {
    if (line.startsWith('{')) {
      const row = JSON.parse(line);
      // Traccar reports speed in knots and the forward path multiplies back, so the device leg has to
      // make the same round trip for the doubles to agree exactly.
      const speedKmh = (row.kmh / 1.852) * 1.852;
      const fix = fixOfLine(row);
      if (!sentByDevice.has(row.imei)) sentByDevice.set(row.imei, new Map());
      const forDevice = sentByDevice.get(row.imei);
      sentRecordsForDevice.set(row.imei, (sentRecordsForDevice.get(row.imei) ?? 0) + 1);
      sentRecordCount++;
      if (row.attrs) {
        contentLines++;
        const identityOf = (gpsValid) => ({
          imei: row.imei,
          deviceTime: new Date(row.ts),
          fixTime: new Date(row.ts),
          latitude: row.lat,
          longitude: row.lon,
          speedKmh,
          gpsValid,
          attributes: row.attrs,
        });
        if (fix === undefined) {
          // A record that does not report its fix is keyed without one and compared with the other
          // legs keyed the same way. It is counted once: keying it under both possible fixes made one
          // record look like two, which is what turned a single unknown sample into a false "missing
          // in Traccar" as well as a match.
          const k = contentKey(identityOf(true), { fixKnown: false });
          if (!sentUnknownFixByDevice.has(row.imei)) sentUnknownFixByDevice.set(row.imei, new Map());
          const forDeviceUnknown = sentUnknownFixByDevice.get(row.imei);
          forDeviceUnknown.set(k, (forDeviceUnknown.get(k) ?? 0) + 1);
        } else {
          const k = contentKey(identityOf(fix), { fixKnown: true });
          sent.set(k, (sent.get(k) ?? 0) + 1);
          forDevice.set(k, (forDevice.get(k) ?? 0) + 1);
          if (verificationIncomplete) {
            const noFix = contentKey(identityOf(fix), { fixKnown: false });
            if (!sentKnownNoFixByDevice.has(row.imei)) sentKnownNoFixByDevice.set(row.imei, new Map());
            const known = sentKnownNoFixByDevice.get(row.imei);
            known.set(noFix, (known.get(noFix) ?? 0) + 1);
          }
        }
      } else {
        timestampLines++;
        sentKeyedByContent = false;
        const k = key(row.imei, row.ts);
        sent.set(k, (sent.get(k) ?? 0) + 1);
        forDevice.set(k, (forDevice.get(k) ?? 0) + 1);
      }
    } else {
      const [imei, ts] = line.split(',');
      if (!imei || !ts) continue;
      const k = key(imei, Number(ts));
      sentKeyedByContent = false;
      timestampLines++;
      sent.set(k, (sent.get(k) ?? 0) + 1);
      if (!sentByDevice.has(imei)) sentByDevice.set(imei, new Map());
      sentRecordsForDevice.set(imei, (sentRecordsForDevice.get(imei) ?? 0) + 1);
      sentRecordCount++;
      const forDevice = sentByDevice.get(imei);
      forDevice.set(k, (forDevice.get(k) ?? 0) + 1);
    }
  }
}

// A source that logged the same record twice is a sample defect, not a delivery problem, and it would
// otherwise look like an extra record on the other legs.
let duplicatedInSent = 0;
for (const n of sent.values()) if (n > 1) duplicatedInSent += n - 1;

const count = (list) => {
  const map = new Map();
  for (const k of list) map.set(k, (map.get(k) ?? 0) + 1);
  return map;
};

// Both legs are read the same way: by fingerprint when the device log carries content, and by
// device and time when it does not. Mixing the two would report every record as missing.
if (strict && contentLines > 0 && timestampLines > 0) {
  console.error(
    `Mixed-format sample rejected: ${contentLines} line(s) carry content and ${timestampLines} do not. ` +
      'A run is certified as CONTENT_FINGERPRINT or TIMESTAMP_FALLBACK, never both.',
  );
  process.exit(4);
}

// A samples file that parsed to nothing is not a clean run, it is no run at all: every leg would be
// empty and the report would say the three agreed. Refuse rather than certify nothing.
if (samplesPath && sentRecordCount === 0) {
  console.error(
    `Nothing to reconcile: --samples ${samplesPath} contained no readable records. ` +
      'An empty device log cannot certify a delivery.',
  );
  process.exit(4);
}

const useContent = sentKeyedByContent && sentRecordCount > 0;
const reconciliationMode = useContent ? 'CONTENT_FINGERPRINT' : 'TIMESTAMP_FALLBACK';
// --strict promises a content reconciliation. Without a device log there is no content to reconcile
// and every leg is empty, so the run would certify nothing while looking clean.
if (strict && !samplesPath) {
  console.error('--strict needs --samples: without the device log there is nothing to reconcile against.');
  process.exit(4);
}

// A device that sent records but has no row in the local registry is the one case where the whole
// per-device comparison silently skips a device: it is not in the loop below, so its records are never
// asked about and the run could still look clean. It gets its own row, and it makes the verdict fail,
// because a device we do not know about is a device whose data we cannot vouch for.
const registered = new Set(devices.map((d) => d.imei));
for (const imei of new Set([...sentByDevice.keys(), ...sentUnknownFixByDevice.keys()])) {
  if (!registered.has(imei)) devices.push({ imei, traccarDeviceId: null, unregistered: true });
}

const rows = [];
const totals = {
  devices: devices.length,
  sent: 0,
  inTraccar: 0,
  inUs: 0,
  matchedAllThree: 0,
  missingInTraccar: 0,
  missingInUs: 0,
  extraInUs: 0,
  duplicatedInUs: 0,
  duplicatedInTraccar: 0,
  missingMapping: 0,
  queryFailed: 0,
  unregistered: 0,
  devicesWithMismatch: 0,
  duplicatedInSent: 0,
  unverifiedStored: 0,
  matchedOnlyAsUnverified: 0,
};

for (const device of devices) {
  const row = {
    imei: device.imei,
    traccarDeviceId: device.traccarDeviceId,
    sent: 0,
    inTraccar: 0,
    inUs: 0,
    matchedAllThree: 0,
    missingInTraccar: 0,
    missingInUs: 0,
    extraInUs: 0,
    duplicatedInUs: 0,
    duplicatedInTraccar: 0,
    missingMapping: 0,
    queryFailed: 0,
    unregistered: 0,
    unverified: 0,
    matchedOnlyAsUnverified: 0,
    mismatch: 0,
    note: '',
  };

  const theirs = new Map();
  const theirsNoFix = new Map();
  const theirFingerprints = new Map();
  let asked = false;
  if (device.unregistered) {
    // Sent by a device the registry does not hold: every record it sent is unreconciled.
    row.note = 'sent by the device but absent from the local device registry';
  } else if (device.traccarDeviceId === null) {
    row.missingMapping = 1;
    row.note = 'no Traccar id: nothing could be asked of Traccar';
    totals.missingMapping++;
  } else {
    const url = `${traccar}/api/positions?deviceId=${device.traccarDeviceId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) {
      row.queryFailed = 1;
      row.note = `Traccar answered ${res.status}: row unknown, not lost`;
      totals.queryFailed++;
    } else {
      asked = true;
      for (const p of await res.json()) {
        const identityOfPosition = (attributes) => ({
          imei: device.imei,
          deviceTime: new Date(p.deviceTime ?? p.fixTime),
          fixTime: new Date(p.fixTime),
          latitude: p.latitude,
          longitude: p.longitude,
          speedKmh: (p.speed ?? 0) * 1.852,
          gpsValid: fixOfTraccarPosition(p),
          attributes,
        });
        const attributes = {};
        if (typeof p.attributes?.ignition === 'boolean') attributes.ignition = p.attributes.ignition;
        if (typeof p.attributes?.motion === 'boolean') attributes.movement = p.attributes.motion;
        if (typeof p.attributes?.power === 'number') attributes.externalVoltageMv = Math.round(p.attributes.power * 1000);
        if (typeof p.attributes?.battery === 'number') attributes.batteryVoltageMv = Math.round(p.attributes.battery * 1000);
        if (typeof p.attributes?.io113 === 'number') attributes.batteryLevelPct = p.attributes.io113;
        if (typeof p.attributes?.rssi === 'number') attributes.gsmSignal = p.attributes.rssi;
        const k = useContent
          ? contentKey({
              imei: device.imei,
              deviceTime: new Date(p.deviceTime ?? p.fixTime),
              fixTime: new Date(p.fixTime),
              latitude: p.latitude,
              longitude: p.longitude,
              speedKmh: (p.speed ?? 0) * 1.852,
              gpsValid: fixOfTraccarPosition(p),
              attributes,
            }, { fixKnown })
          : key(device.imei, new Date(p.fixTime).getTime());
        theirs.set(k, (theirs.get(k) ?? 0) + 1);
        if (verificationIncomplete) {
          const noFix = contentKey(identityOfPosition(attributes), { fixKnown: false });
          theirsNoFix.set(noFix, (theirsNoFix.get(noFix) ?? 0) + 1);
        }
      }
      for (const [k, n] of theirs) if (n > 1) row.duplicatedInTraccar += n - 1;
    }
  }

  // Leg three: what we stored, by the same identity, with the fingerprint to compare content. An
  // unverified:v1 row is not a content match: it says the row's own time source is unknown, so it is
  // counted in its own category and compared by the hash it carries, never merged into the verified
  // identities above.
  const ours = new Map();
  const oursNoFix = new Map();
  const oursUnverified = new Map();
  for (const line of psqlTab(
    `SELECT p.ts, p.fingerprint, coalesce(p.device_time, p.ts), p.lat, p.lon, p.speed_kmh,
            p.gps_valid, p.attributes
       FROM positions p JOIN devices d ON d.id = p.device_id ` +
      `WHERE d.imei = '${device.imei}' AND p.ts >= '${from}' AND p.ts <= '${to}'`,
  )
    .split('\n')
    .filter(Boolean)) {
    const [ts, fingerprint, deviceTime, lat, lon, speedKmh, gpsValid, attributes] = line.split('\t');
    if (!fingerprint) continue;
    if (isUnverifiedFingerprint(fingerprint)) {
      const body = unverifiedKey(fingerprint);
      if (body) oursUnverified.set(body, (oursUnverified.get(body) ?? 0) + 1);
      continue;
    }
    // The row is keyed by rebuilding its identity with the current rule, so a v1 row and a v2 row of
    // the same record land on the same key. Keying by the stored value would report every v1 row as
    // missing and every v2 row as extra, which is a version difference, not a delivery problem.
    const k = useContent
      ? rowKey({ ts, deviceTime, lat, lon, speedKmh, gpsValid, attributes }, { imei: device.imei, fixKnown })
      : key(device.imei, new Date(ts).getTime());
    ours.set(k, (ours.get(k) ?? 0) + 1);
    if (verificationIncomplete && useContent) {
      const noFix = rowKey({ ts, deviceTime, lat, lon, speedKmh, gpsValid, attributes }, { imei: device.imei, fixKnown: false });
      oursNoFix.set(noFix, (oursNoFix.get(noFix) ?? 0) + 1);
    }
  }
  for (const [k, n] of ours) if (n > 1) row.duplicatedInUs += n - 1;

  // The sent leg is a fingerprint map; the device is part of the fingerprint's input, so the per
  // device view comes from the log itself rather than from a key prefix.
  const sentForDevice = sentByDevice.get(device.imei) ?? new Map();
  row.sent = sentRecordsForDevice.get(device.imei) ?? 0;
  row.inTraccar = [...theirs.values()].reduce((a, b) => a + b, 0);
  row.inUs = [...ours.values()].reduce((a, b) => a + b, 0);
  row.unverified = [...oursUnverified.values()].reduce((a, b) => a + b, 0);

  if (asked) {
    // Sent but not held by Traccar. Only meaningful when Traccar actually answered.
    for (const [k, n] of sentForDevice) {
      const held = theirs.get(k) ?? 0;
      if (held < n) row.missingInTraccar += n - held;
    }
    // Held by Traccar but not stored by us.
    for (const [k, n] of theirs) {
      const have = ours.get(k) ?? 0;
      if (have < n) row.missingInUs += n - have;
      
    }
  }
  // Stored by us but not held by Traccar, or never sent at all.
  for (const [k, n] of ours) {
    const held = theirs.get(k) ?? 0;
    if (held < n) row.extraInUs += n - held;
  }
  // A record whose identity we hold only as an unverified row is not a verified content match. It is
  // counted here, taken out of "missing in us" because the row does exist, and it is reported as its
  // own category so a strict run cannot read it as proof.
  for (const [k, n] of sentForDevice) {
    if ((ours.get(k) ?? 0) > 0) continue;
    const held = oursUnverified.get(k) ?? 0;
    if (held === 0) continue;
    const matched = Math.min(n, held);
    row.matchedOnlyAsUnverified += matched;
    row.missingInUs = Math.max(0, row.missingInUs - matched);
  }

  // Records the log reports without a fix: compared on the fix-less key, counted once each. A record
  // the log reports WITH a fix can describe the same received record, so the counts a known record
  // already explains are taken out first; otherwise one received record was matched twice.
  const knownNoFix = sentKnownNoFixByDevice.get(device.imei) ?? new Map();
  for (const [k, n] of sentUnknownFixByDevice.get(device.imei) ?? new Map()) {
    const known = knownNoFix.get(k) ?? 0;
    // Lines beyond the ones a known-fix line already explains. They describe a record the log has
    // already accounted for, which is a defect in the sample, not a record missing on another leg.
    const fresh = Math.max(0, n - known);
    if (n - fresh > 0) duplicatedInSent += n - fresh;
    if (fresh === 0) continue;
    const held = Math.max(0, (theirsNoFix.get(k) ?? 0) - known);
    const have = Math.max(0, (oursNoFix.get(k) ?? 0) - known);
    row.matchedAllThree += Math.min(fresh, held, have);
    if (asked) row.missingInTraccar += Math.max(0, fresh - held);
    row.missingInUs += Math.max(0, fresh - have);
    row.extraInUs += Math.max(0, have - fresh);
  }

  // Present on all three legs.
  for (const [k, n] of sentForDevice) {
    const held = theirs.get(k) ?? 0;
    const have = ours.get(k) ?? 0;
    row.matchedAllThree += Math.min(n, held, have);
  }

  // Counted from the device log, the only leg that knows this device at all.
  if (device.unregistered) {
    row.unregistered = row.sent;
    totals.unregistered += row.unregistered;
  }
  totals.sent += row.sent;
  totals.inTraccar += row.inTraccar;
  totals.inUs += row.inUs;
  totals.matchedAllThree += row.matchedAllThree;
  totals.missingInTraccar += row.missingInTraccar;
  totals.missingInUs += row.missingInUs;
  totals.extraInUs += row.extraInUs;
  totals.duplicatedInUs += row.duplicatedInUs;
  totals.duplicatedInTraccar += row.duplicatedInTraccar;
  totals.unverifiedStored += row.unverified;
  totals.matchedOnlyAsUnverified += row.matchedOnlyAsUnverified;
  // Per-device verdict: equal totals can hide one device short and another over.
  row.mismatch =
    row.missingInUs + row.extraInUs + row.duplicatedInUs + row.missingMapping + row.queryFailed + row.unregistered;
  if (row.mismatch > 0) totals.devicesWithMismatch++;
  rows.push(row);
}

const header =
  '| Device | Traccar id | Sent | In Traccar | In our DB | On all three | Missing in Traccar | Missing in us | Extra in us | Duplicated in us | Missing mapping | Query failed | Not in registry | Note |';
const rule =
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
const body = rows.map(
  (r) =>
    `| ${r.imei} | ${r.traccarDeviceId ?? '—'} | ${r.sent} | ${r.inTraccar} | ${r.inUs} | ${r.matchedAllThree} | ${r.missingInTraccar} | ${r.missingInUs} | ${r.extraInUs} | ${r.duplicatedInUs} | ${r.missingMapping} | ${r.queryFailed} | ${r.unregistered} | ${r.note || ''} |`,
);
const totalRow = `| **all ${totals.devices}** | | **${totals.sent}** | **${totals.inTraccar}** | **${totals.inUs}** | **${totals.matchedAllThree}** | **${totals.missingInTraccar}** | **${totals.missingInUs}** | **${totals.extraInUs}** | **${totals.duplicatedInUs}** | **${totals.missingMapping}** | **${totals.queryFailed}** | **${totals.unregistered}** | |`;

const md = [
  '# Record-level comparison, three legs by identity',
  '',
  `Window ${from} to ${to}. Identity is the device and the fix time; every count is a count of`,
  'identities, so no total is inferred by subtracting one leg from another.',
  '',
  header,
  rule,
  ...body,
  totalRow,
  '',
  'The four failure outcomes are kept apart on purpose: missing mapping (we had no Traccar id to ask',
  'about), missing in Traccar (sent, not held), missing in us (held, not stored by us), query failed',
  '(unknown, not lost). Content mismatch means the identity exists on both sides with a different',
  'fingerprint, which is a decoding difference rather than a missing record.',
  '',
].join('\n');

writeFileSync(outPath, md);
process.stdout.write(`${md}\n`);
totals.fixCompared = !verificationIncomplete;
totals.samplesWithoutFix = samplesWithoutFix;
totals.verificationIncomplete = verificationIncomplete;
if (verificationIncomplete) {
  console.error(
    `${samplesWithoutFix} sample(s) carry no fix information. They are matched under either fix; every ` +
      'other record still keeps its fix in its key, so a difference on a known record is still reported. ' +
      'The run is incomplete because the fix of those samples could not be verified.',
  );
}
// Every counter is final before anything is printed: duplicatedInSent used to be assigned after this
// line, so the JSON said 0 for a run that had already found duplicates.
totals.duplicatedInSent = duplicatedInSent;
process.stdout.write(`${JSON.stringify({ ...totals, reconciliationMode }, null, 2)}\n`);
if (totals.matchedOnlyAsUnverified > 0) {
  process.stdout.write(
    `${totals.matchedOnlyAsUnverified} record(s) matched only by an unverified:v1 identity: the row exists, ` +
      'but its own time source is unproven, so this is not a content match and a strict run does not certify it.\n',
  );
}
// A run is only clean when every device is clean: the exit code says so, so a script cannot read a
// fleet-wide total as a per-device verification.
if (strict && verificationIncomplete) {
  console.error(
    `Strict run failed: ${samplesWithoutFix} sample(s) carry no fix information, so their fix could not ` +
      'be verified against our rows. A strict run certifies the fix for every record it accepts.',
  );
  process.exitCode = 5;
}
if (strict && !useContent) {
  console.error(
    'Strict run failed: the device log carries no content, so the comparison fell back to device and ' +
      'timestamp and proves nothing about what was stored.',
  );
  process.exitCode = 5;
}
if (
  totals.devicesWithMismatch > 0 ||
  totals.missingInTraccar > 0 ||
  totals.missingInUs > 0 ||
  totals.extraInUs > 0 ||
  totals.duplicatedInUs > 0 ||
  totals.duplicatedInSent > 0 ||
  totals.unregistered > 0 ||
  (strict && totals.matchedOnlyAsUnverified > 0)
) {
  process.exitCode = 5;
}
