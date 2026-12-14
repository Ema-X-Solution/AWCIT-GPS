// Proves that Traccar's position windows mean what they say, in UTC.
//
// A window that silently lands hours away returns nothing and looks like an empty period, which is
// how a replay "succeeds" with zero records. This asks for a wide window and a narrow window inside
// it and compares the records by identity, not by count.
//
// Usage:
//   node scripts/loadtest/window-check.mjs --device-id 1 \
//     --from 2026-12-14T22:30:00Z --to 2026-12-15T00:00:00Z \
//     --inner-from 2026-12-14T22:40:00Z --inner-to 2026-12-14T22:45:00Z
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const traccar = arg('traccar', 'http://127.0.0.1:8082');
const token = arg('token', 'local-service-token');
const deviceId = arg('device-id');
const from = arg('from');
const to = arg('to');
const innerFrom = arg('inner-from');
const innerTo = arg('inner-to');

for (const [name, value] of [['device-id', deviceId], ['from', from], ['to', to], ['inner-from', innerFrom], ['inner-to', innerTo]]) {
  if (!value) {
    console.error(`--${name} is required`);
    process.exit(1);
  }
}
for (const value of [from, to, innerFrom, innerTo]) {
  if (!/([zZ]|[+-]\d{2}:\d{2})$/.test(value)) {
    console.error(`window bounds must carry an explicit zone: ${value}`);
    process.exit(1);
  }
}

const fetchWindow = async (a, b) => {
  const url = `${traccar}/api/positions?deviceId=${deviceId}&from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Traccar answered ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body)) throw new Error('Traccar returned something that is not a list');
  return body;
};

/** Identity of a record as Traccar reports it: its own id plus the instant it was fixed at. */
const identity = (p) => `${p.id}@${new Date(p.fixTime).toISOString()}`;

const outer = await fetchWindow(from, to);
const inner = await fetchWindow(innerFrom, innerTo);
const outerSet = new Set(outer.map(identity));
const innerIds = inner.map(identity);
const missing = innerIds.filter((id) => !outerSet.has(id));

const report = {
  deviceId: Number(deviceId),
  window: { from, to },
  innerWindow: { from: innerFrom, to: innerTo },
  outerRecords: outer.length,
  innerRecords: inner.length,
  innerNotInOuter: missing.length,
  sampleInner: innerIds.slice(0, 3),
  verdict: inner.length > 0 && missing.length === 0 ? 'PASS' : 'FAIL',
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (report.verdict !== 'PASS') {
  console.error(
    inner.length === 0
      ? 'The inner window returned nothing: the window bounds and the stored times do not agree.'
      : 'The inner window returned records the wide window does not hold: the windows are inconsistent.',
  );
  process.exit(2);
}
