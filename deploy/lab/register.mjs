#!/usr/bin/env node
/**
 * What the lab needs on our side, through the product's own API - no SQL against our database.
 *
 *   docker exec -i gl200-lab-api-1 node --input-type=module - < deploy/lab/register.mjs
 *
 * Activates the two gateway protocols, creates the vehicle, and registers one device per protocol.
 * Idempotent: an existing vehicle or device is reported and left alone, so a second run is a no-op.
 */
const BASE = process.env.API_URL ?? 'http://api:4000/api';
const EMAIL = process.env.ADMIN_EMAIL ?? 'lab-admin@awcit.test';
const PASSWORD = process.env.ADMIN_PASSWORD ?? 'lab-only-password';
const VEHICLE = process.env.LAB_VEHICLE ?? 'Lab vehicle';
const DEVICES = [
  { imei: '351564056291499', protocol: 'gl200', model: 'GL200' },
  { imei: '864717003283581', protocol: 'gt06', model: 'GT06' },
  { imei: '869000000000555', protocol: 'teltonika', model: 'Teltonika' },
];

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const [k, v] = pair.split('=');
    if (k === 'awcit_session') cookie = cookie.replace(/awcit_session=[^;]*;?\s*/g, '') + `awcit_session=${v}; `;
    if (k === 'awcit_role') cookie = cookie.replace(/awcit_role=[^;]*;?\s*/g, '') + `awcit_role=${v}`;
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}

const login = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
if (login.status >= 300) throw new Error(`sign-in failed: ${login.status} ${JSON.stringify(login.json)}`);
console.log(`signed in as ${EMAIL}`);

for (const id of ['gl200', 'gt06']) {
  const r = await call('PATCH', `/protocol-activation/${id}`, { status: 'active', reason: 'lab setup' });
  const row = r.json ?? {};
  console.log(`activate ${id}: ${r.status} receivable=${row.receivable} ${row.notReceivableReason ?? ''}`);
}

const vehicles = await call('GET', '/vehicles');
const existingVehicle = (Array.isArray(vehicles.json) ? vehicles.json : []).find((v) => v.name === VEHICLE);
const vehicle = existingVehicle ?? (await call('POST', '/vehicles', { name: VEHICLE, plate: 'LAB-1' })).json;
console.log(`vehicle ${vehicle.name} ${vehicle.id}${existingVehicle ? ' (already there)' : ''}`);

const devices = await call('GET', '/devices');
const known = new Map((Array.isArray(devices.json) ? devices.json : []).map((d) => [d.imei, d]));
for (const d of DEVICES) {
  const found = known.get(d.imei);
  if (found) {
    console.log(`device ${d.protocol} ${d.imei} already registered (traccar id ${found.traccarDeviceId})`);
    continue;
  }
  const r = await call('POST', '/devices', { imei: d.imei, protocol: d.protocol, model: d.model, vehicleId: vehicle.id });
  console.log(`device ${d.protocol} ${d.imei}: ${r.status} ${r.status < 300 ? r.json.id : JSON.stringify(r.json)}`);
}
