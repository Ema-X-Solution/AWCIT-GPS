// One-shot setup for a fresh Traccar 6 container.
//
// Traccar 6 keeps each protocol's port and transport in its own database and opens every protocol's
// port on first start (5001-5269). For us that means: the Teltonika port has to be set to the one the
// devices use, and the other 268 protocols have to be switched off.
//
// Runs against the API only: no Traccar file is patched, no source is forked.
const base = process.env.TRACCAR_URL ?? 'http://127.0.0.1:8082';
const email = process.env.TRACCAR_ADMIN_EMAIL ?? '';
const password = process.env.TRACCAR_ADMIN_PASSWORD ?? '';
// The port Traccar listens on inside its container, which is the port the compose file publishes
// (5028:5028). The default has to be that number: a default of 5027 would leave Traccar listening on
// a port nothing publishes, and every device would fail to connect with no error on our side.
// Which protocol this deployment serves, and on which port. On the server that is GT06 on 5023 and
// nothing else. Teltonika stays with our own ingest and is switched off here unless a local test asks
// for it explicitly.
const enabledProtocol = process.env.TRACCAR_ENABLED_PROTOCOL ?? 'gt06';
const enabledPort = Number(process.env.TRACCAR_ENABLED_PORT ?? 5023);
const enableTeltonika = process.env.TRACCAR_ENABLE_TELTONIKA === 'true';
const teltonikaPort = Number(process.env.TRACCAR_TELTONIKA_PORT ?? 5028);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForTraccar() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${base}/api/server`);
      if (res.ok) return await res.json();
    } catch {
      // not up yet
    }
    await sleep(2000);
  }
  throw new Error('Traccar did not answer on ' + base);
}

async function ensureAdmin(server) {
  if (!server.newServer) return;
  if (!email || !password) throw new Error('Traccar is a new server: set TRACCAR_ADMIN_EMAIL and TRACCAR_ADMIN_PASSWORD');
  const res = await fetch(`${base}/api/users`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'AWCIT', email, password }),
  });
  if (!res.ok) throw new Error(`could not create the admin user: HTTP ${res.status}`);
}

async function login() {
  const res = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }).toString(),
  });
  if (!res.ok) throw new Error(`login failed: HTTP ${res.status}`);
  const cookie = res.headers.get('set-cookie');
  if (!cookie) throw new Error('login returned no session cookie');
  return cookie.split(';')[0];
}

async function main() {
  const server = await waitForTraccar();
  await ensureAdmin(server);
  const session = await login();

  const list = await fetch(`${base}/api/protocols`, { headers: { cookie: session } });
  const protocols = await list.json();
  let disabled = 0;
  let enabled = 0;
  for (const protocol of protocols) {
    const isEnabled = protocol.protocol === enabledProtocol;
    const isTeltonika = protocol.protocol === 'teltonika';
    const transport = isEnabled ? 'TCP' : isTeltonika && enableTeltonika ? 'ALL' : 'DISABLED';
    const port = isEnabled ? enabledPort : isTeltonika ? teltonikaPort : protocol.port;
    const body = { ...protocol, port, transport };
    if (protocol.transport === transport && protocol.port === port) continue;
    const res = await fetch(`${base}/api/protocols/${protocol.id}`, {
      method: 'PUT',
      headers: { cookie: session, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`could not update ${protocol.protocol}: HTTP ${res.status}`);
    if (isEnabled) enabled++;
    else disabled++;
  }
  console.log(`${enabledProtocol} on port ${enabledPort}, ${disabled} protocol(s) disabled, teltonika ${enableTeltonika ? `on ${teltonikaPort} for local testing` : 'disabled'}`);
  // No restart: Traccar re-creates a protocol's listener as soon as its row changes. Measured on
  // 6.18.1, disabling closed the socket and enabling reopened it within three seconds.
  console.log('listeners are re-created by Traccar itself; no restart needed');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
