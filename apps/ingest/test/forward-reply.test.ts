import { parseForwardBody, toForwardRecord, toForwardReply } from '../src/forward/traccar-payload';

/** What Traccar 6.18.1 forwards for a Teltonika codec 12 answer: a position with a `result`, no fix. */
const answer = {
  position: {
    id: 0,
    attributes: { priority: 1, result: 'getinfo: OK' },
    deviceId: 3,
    protocol: 'teltonika',
    serverTime: '2026-12-22T21:15:04.120+00:00',
    deviceTime: '2026-12-22T21:15:04.110+00:00',
    fixTime: '2026-12-22T21:15:04.110+00:00',
    valid: false,
    speed: 0,
    course: 0,
    address: null,
  },
  device: { id: 3, name: '860000000000003', uniqueId: '860000000000003', status: 'online' },
};

/**
 * A device's answer to a command.
 *
 * The one thing this holds: an answer is not a position. It has no coordinates, and reading it as one
 * used to refuse it as `bad-coordinates` - the operator saw a command marked sent and never saw what the
 * device said back.
 */
describe('a forwarded device answer', () => {
  it('is read as a reply, not refused as a position', () => {
    const parsed = parseForwardBody(answer);
    expect(parsed.rejected).toEqual([]);
    expect(parsed.records).toEqual([]);
    expect(parsed.replies).toHaveLength(1);
    expect(parsed.replies[0]).toMatchObject({ identifier: '860000000000003', text: 'getinfo: OK' });
    expect(parsed.replies[0].receivedAt.toISOString()).toBe('2026-12-22T21:15:04.120Z');
  });

  it('keeps the attributes the answer came with', () => {
    const reply = toForwardReply(answer.position as any, answer.device);
    expect(reply?.attributes).toMatchObject({ result: 'getinfo: OK' });
    expect(reply?.traccarDeviceId).toBe(3);
  });

  it('trims the text and refuses an empty one, which is not an answer', () => {
    const padded = toForwardReply({ ...answer.position, attributes: { result: '  ok \n' } } as any, answer.device);
    expect(padded?.text).toBe('ok');
    // An empty result is not an answer: it falls through to the position reader, which refuses it for
    // having no coordinates rather than storing an empty reply.
    const empty = parseForwardBody({ ...answer, position: { ...answer.position, attributes: { result: '   ' } } });
    expect(empty.replies).toEqual([]);
    expect(empty.rejected[0]?.reason).toBe('bad-coordinates');
  });

  it('reads an answer as an answer even when Traccar attached the last fix to it', () => {
    // What production sends: a codec 12 frame carries no coordinates of its own, and Traccar fills in
    // the last fix the device reported. Reading that as a position stored a fix the device never sent
    // and left the answer unread (2026-12-23).
    const both = {
      ...answer,
      position: { ...answer.position, latitude: 24.7139022, longitude: 46.6756658, attributes: { result: 'ok', sat: 9 } },
    };
    const parsed = parseForwardBody(both);
    expect(parsed.replies).toHaveLength(1);
    expect(parsed.replies[0]).toMatchObject({ identifier: '860000000000003', text: 'ok' });
    expect(parsed.records).toEqual([]);
  });

  it('refuses an answer from a record with no identifier', () => {
    const parsed = parseForwardBody({ position: answer.position });
    expect(parsed.replies).toEqual([]);
    expect(parsed.rejected[0]?.reason).toBe('invalid-identifier');
  });

  it('reads a batch with an answer and a position, one of each', () => {
    const parsed = parseForwardBody([
      answer,
      { ...answer, position: { ...answer.position, attributes: { sat: 7 }, latitude: 30.0444, longitude: 31.2357 } },
    ]);
    expect(parsed.replies).toHaveLength(1);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.rejected).toEqual([]);
  });
});

/**
 * The shape production actually stored fourteen times (2026-12-23/24): a codec 12 answer that Traccar
 * dressed with the device's last fix. `raw.type`/`raw.result` in the row are Traccar's `type` and
 * `result` after the bounded-attribute prefix; this is what arrives before it.
 */
const productionAnswer = {
  position: {
    id: 0,
    attributes: {
      type: 6,
      result: 'Param ID:101 Value:1',
      hours: 26768000,
      distance: 60300,
      totalDistance: 70390,
      io240: 0,
      motion: false,
    },
    deviceId: 21,
    protocol: 'teltonika',
    serverTime: '2026-12-23T01:20:21.620+00:00',
    deviceTime: '2026-12-23T01:20:21.620+00:00',
    fixTime: '2026-12-23T01:20:19.000+00:00',
    valid: true,
    latitude: 26.43659,
    longitude: 50.09342,
    altitude: 4,
    speed: 0,
    course: 190,
  },
  device: { id: 21, name: '862129085093692', uniqueId: '862129085093692', status: 'online' },
};

describe('a command answer is never a position', () => {
  it('reads the production shape as an answer, with the fix Traccar attached left out', () => {
    const parsed = parseForwardBody(productionAnswer);
    expect(parsed.records).toEqual([]);
    expect(parsed.rejected).toEqual([]);
    expect(parsed.replies).toHaveLength(1);
    expect(parsed.replies[0].text).toBe('Param ID:101 Value:1');
    expect(parsed.replies[0].identifier).toBe('862129085093692');
  });

  it('refuses the answer even when the converter is called directly', () => {
    // Every path that stores what Traccar forwards goes through one classifier, and the converter
    // underneath refuses the frame on its own as well: a caller cannot store it by skipping the first.
    expect(toForwardRecord(productionAnswer.position as never, productionAnswer.device)).toBe('command-reply');
  });

  it('refuses a codec 12 axle answer, which has no text at all', () => {
    // The truck weight sensor's answer: Traccar turns `UUUUww...SSS` into axle keys instead of a result,
    // and the frame still inherits the last fix.
    const axle = {
      ...productionAnswer,
      position: {
        ...productionAnswer.position,
        attributes: { type: 6, axle1: 1200, loadTruck: 3400, loadTrailer: 0 },
      },
    };
    const parsed = parseForwardBody(axle);
    expect(parsed.records).toEqual([]);
    expect(parsed.replies).toEqual([]);
    expect(parsed.rejected[0]?.reason).toBe('command-reply');
  });

  it('keeps a real position that carries a type attribute from another protocol', () => {
    // Fourteen protocols Traccar decodes set `type` on their real positions (GT06, Ruptela, Suntech,
    // GL200 among them). Reading `type` alone as "an answer" would have thrown those fixes away.
    const gt06 = {
      position: {
        ...productionAnswer.position,
        protocol: 'gt06',
        attributes: { type: 18, sat: 9, ignition: true, power: 12.4, battery: 4.1 },
      },
      device: { id: 22, name: '869000000000779', uniqueId: '869000000000779', status: 'online' },
    };
    const parsed = parseForwardBody(gt06);
    expect(parsed.replies).toEqual([]);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0].position.latitude).toBe(26.43659);
  });
});
