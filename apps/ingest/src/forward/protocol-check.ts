/**
 * Does the protocol Traccar says it decoded match the protocol this device was registered as?
 *
 * A gateway device is one Traccar decodes. Which protocol Traccar used is a fact it puts on every
 * forwarded position (`position.protocol`), and our own row says which protocol we agreed with the
 * customer. When the two disagree, one of them is wrong, and the record lands on a vehicle under a
 * decoder nobody chose: a GT06 registered as a Teltonika, or a device re-pointed at another family's
 * port. Nothing downstream can tell afterwards, because a position carries no protocol of its own.
 *
 * Three answers, not two:
 *  - `match`: store it.
 *  - `absent`: the record does not name a protocol at all. That is not a mismatch, it is a missing
 *    fact, and refusing data over a missing diagnostic field would drop positions on the floor. The
 *    record is stored and counted, so a forwarder that stops sending the field is visible.
 *  - `mismatch`: refused when `PROTOCOL_ENFORCEMENT=1`, stored and counted when it is not. The flag
 *    is the same shape as `ROUTE_ENFORCEMENT` and exists for the same reason: refusing data on a rule
 *    nobody has run against the real fleet is how a working device stops reporting at 3 a.m.
 */

export type ProtocolVerdict = 'match' | 'absent' | 'mismatch';

export function protocolEnforcementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PROTOCOL_ENFORCEMENT === '1';
}

/**
 * `expected` is the device's registered protocol, which is the id Traccar uses for it: the registry
 * refuses to give a Traccar-decoded protocol a different Traccar id, so the two can be compared
 * directly. `reported` is what the record says, already lowercased and trimmed by the payload reader.
 */
export function protocolVerdict(expected: string | null | undefined, reported: string | null | undefined): ProtocolVerdict {
  const want = (expected ?? '').trim().toLowerCase();
  const got = (reported ?? '').trim().toLowerCase();
  if (!got || !want) return 'absent';
  return want === got ? 'match' : 'mismatch';
}
