// Prints the SHA-256 hex to store in devices.auth_secret_hash for a device secret read from
// stdin (never from argv, which lands in shell history and process lists). See docs/DEVICE-AUTH.md.
//
//   printf '%s' "$SECRET" | node scripts/db/hash-device-secret.mjs
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const secret = readFileSync(0, 'utf8').replace(/\n$/, '');
if (!secret) {
  console.error('no secret on stdin');
  process.exit(2);
}
process.stdout.write(`${createHash('sha256').update(secret).digest('hex')}\n`);
