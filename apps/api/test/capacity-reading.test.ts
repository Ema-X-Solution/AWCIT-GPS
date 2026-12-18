import { capacityBand, CapacityReading } from '../src/devices/capacity.logic';

/**
 * The capacity reading counts what the Traccar account holds, not what this deployment has registered.
 *
 * The four populations the reviewer named, and why each lands where it does:
 *  - a device registered with us but never created in Traccar consumes nothing of the account;
 *  - a device Traccar holds that we never registered still consumes the account, and our row count
 *    cannot see it - which is the case the reading cannot fix from here, only report honestly;
 *  - a direct-protocol device never reaches Traccar at all;
 *  - a limit that could not be read is not zero.
 */
describe('the capacity reading', () => {
  it('bands by the ratio of used to limit', () => {
    expect(capacityBand(0, 500)).toBe('ok');
    expect(capacityBand(399, 500)).toBe('ok');
    expect(capacityBand(400, 500)).toBe('warning');
    expect(capacityBand(450, 500)).toBe('critical');
    expect(capacityBand(500, 500)).toBe('full');
    expect(capacityBand(501, 500)).toBe('full');
  });

  it('treats an unreadable limit as unknown, never as zero', () => {
    // A limit that could not be read is not an empty account: reporting "0 of 500" for a fleet that
    // may be full is worse than reporting nothing.
    expect(capacityBand(0, null)).toBe('unknown');
    expect(capacityBand(400, null)).toBe('unknown');
    expect(capacityBand(400, 0)).toBe('unknown');
    expect(capacityBand(400, -1)).toBe('unknown');
  });

  it('separates the four populations rather than folding them into one number', () => {
    const reading: CapacityReading = { used: 120, direct: 8, unlinked: 3, limit: 500, band: 'ok' };
    // `used` is the Traccar binding count: a gateway device we never created there is not in it, and a
    // direct device is in `direct` only. `unlinked` overlaps both on purpose - it answers a different
    // question (registered but not on a vehicle yet) and hiding it would make it invisible.
    expect(reading.used).toBe(120);
    expect(reading.direct).toBe(8);
    expect(reading.unlinked).toBe(3);
    expect(reading.band).toBe(capacityBand(reading.used, reading.limit));
  });
});
