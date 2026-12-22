import { AttributeValue } from '@awcit/core';
import {
  ELECTRON_EVENT_CODE_PERIODIC,
  ElectronPayloadError,
  ElectronPosition,
  isElectronSendableTime,
  toElectronEvent,
} from '../src/electron/electron-payload';

/**
 * The mapper, field by field against the provider guide.
 *
 * The example in §4.3 of the Electron AVL Provider API Guide (v1.1) is the reference: the position
 * below carries the values that example carries, and the event the mapper produces is compared with
 * the example itself - key by key, and then as a whole object, so a field that appears unasked fails
 * the test as loudly as one that is missing.
 *
 * The example also carries three fields we do not have (`hdop`, `engine_rpm`, `tanker_weight`). They
 * are asserted absent: the guide's own §4.2 rule is that a sensor that did not report is left out,
 * never sent as 0, and inventing them would be worse than either.
 */

const GUIDE_EXAMPLE_EVENT = {
  device_id: '359892000000099',
  mobile_id: '359892000000099',
  unit_id: 'SIM-U1',
  event_code: 2,
  event_time: 1714380000,
  lat: 24.7136,
  lon: 46.6753,
  speed: 80,
  heading: 45,
  fix_status: 1,
  sats_used: 10,
  ignition: 1,
  voltage: 13.2,
  fuel_level_pct: 62,
};

/** The position that produces the guide's example: the same values, in our own units. */
const guidePosition = (): ElectronPosition => ({
  timestamp: new Date(1714380000 * 1000),
  latitude: 24.7136,
  longitude: 46.6753,
  // The guide's example carries no altitude; our column is nullable for exactly that reason.
  altitude: null,
  heading: 45,
  satellites: 10,
  speedKmh: 80,
  gpsValid: true,
  attributes: {
    // The Teltonika IO elements our storage keeps: millivolts, percent, a boolean ignition.
    ignition: true,
    externalVoltageMv: 13200,
    fuelLevelPct: 62,
  } as Record<string, AttributeValue>,
});

const build = (overrides: Partial<ElectronPosition> = {}, source: { imei?: string; unitId?: string } = {}) =>
  toElectronEvent({
    imei: source.imei ?? '359892000000099',
    unitId: source.unitId ?? 'SIM-U1',
    position: { ...guidePosition(), ...overrides },
  });

describe('the event the guide shows, reproduced', () => {
  it('reproduces every field the example carries, with the same value', () => {
    const event = build() as unknown as Record<string, unknown>;
    for (const [field, value] of Object.entries(GUIDE_EXAMPLE_EVENT)) {
      expect({ field, value: event[field] }).toEqual({ field, value });
    }
  });

  it('carries the eight required fields, and the event code is 2', () => {
    const event = build();
    for (const field of ['device_id', 'mobile_id', 'unit_id', 'event_code', 'event_time', 'lat', 'lon', 'speed'] as const) {
      expect(event[field]).toBeDefined();
    }
    expect(event.event_code).toBe(ELECTRON_EVENT_CODE_PERIODIC);
    expect(ELECTRON_EVENT_CODE_PERIODIC).toBe(2);
  });

  it('leaves out the guide fields we do not have instead of sending a zero', () => {
    const event = build() as unknown as Record<string, unknown>;
    for (const field of ['hdop', 'engine_rpm', 'tanker_weight', 'device_power_mode', 'network_type', 'accel_x', 'gyro_x']) {
      expect(event).not.toHaveProperty(field);
    }
  });

  it('sends nothing beyond the example’s fields and the ones it can support from what we hold', () => {
    // `external_power` is not in the example because the sample provider did not send it; we can derive
    // it from the vehicle supply we do hold, so it is the one field the example lacks. Anything else
    // appearing here would be a field nobody asked for.
    const event = build() as unknown as Record<string, unknown>;
    const allowed = new Set([...Object.keys(GUIDE_EXAMPLE_EVENT), 'external_power']);
    for (const key of Object.keys(event)) expect(allowed.has(key)).toBe(true);
  });
});

describe('time', () => {
  it('sends epoch seconds, floored, in UTC', () => {
    const event = build({ timestamp: new Date('2026-12-21T23:59:59.900Z') });
    expect(event.event_time).toBe(Math.floor(Date.parse('2026-12-21T23:59:59.900Z') / 1000));
    expect(Number.isInteger(event.event_time)).toBe(true);
  });

  it('refuses a position with no usable time', () => {
    expect(() => build({ timestamp: new Date('not a date') })).toThrow(ElectronPayloadError);
  });

  it('knows the window the guide accepts', () => {
    const now = new Date('2026-12-22T00:00:00Z');
    expect(isElectronSendableTime(new Date('2026-12-21T23:00:00Z'), now)).toBe(true);
    expect(isElectronSendableTime(new Date('2026-12-20T23:00:00Z'), now)).toBe(false); // 25 hours old
    expect(isElectronSendableTime(new Date('2026-12-22T00:04:00Z'), now)).toBe(true); // 4 minutes ahead
    expect(isElectronSendableTime(new Date('2026-12-22T00:06:00Z'), now)).toBe(false); // 6 minutes ahead
  });
});

describe('the optional fields we do have', () => {
  it('converts millivolts to volts and metres to kilometres', () => {
    const event = build({
      attributes: {
        ignition: false,
        externalVoltageMv: 12400,
        batteryVoltageMv: 4100,
        totalOdometerM: 123456,
        fuelLevelPct: 61.5,
        gsmSignal: -71,
      },
    });
    expect(event.voltage).toBe(12.4);
    expect(event.internal_voltage).toBe(4.1);
    expect(event.odometer_km).toBe(123.456);
    expect(event.fuel_level_pct).toBe(61.5);
    expect(event.signal_strength_dbm).toBe(-71);
    expect(event.ignition).toBe(0);
  });

  it('reads the standard odometer name when the Teltonika element is absent', () => {
    expect(build({ attributes: { odometerM: 5000 } }).odometer_km).toBe(5);
  });

  it('prefers the device total over the standard name when both are present', () => {
    expect(build({ attributes: { odometerM: 5000, totalOdometerM: 9000 } }).odometer_km).toBe(9);
  });

  it('says the external supply is connected or gone, and says nothing when the device does not report it', () => {
    expect(build({ attributes: { externalVoltageMv: 12400 } }).external_power).toBe(true);
    expect(build({ attributes: { externalVoltageMv: 3900 } }).external_power).toBe(false);
    expect(build({ attributes: {} })).not.toHaveProperty('external_power');
  });

  it('sends a fix status either way, because gpsValid is always a real report', () => {
    expect(build({ gpsValid: true }).fix_status).toBe(1);
    expect(build({ gpsValid: false }).fix_status).toBe(0);
  });

  it('keeps a reported zero as a zero', () => {
    // Zero millivolts is a real reading: the supply is cut. It is not the same as "not reported".
    const event = build({ attributes: { externalVoltageMv: 0 } });
    expect(event.voltage).toBe(0);
    expect(event.external_power).toBe(false);
  });

  it('leaves out every optional field a position does not carry', () => {
    const event = toElectronEvent({
      imei: '359892000000099',
      unitId: 'SIM-U1',
      position: {
        timestamp: new Date(1714380000 * 1000),
        latitude: 24.7136,
        longitude: 46.6753,
        altitude: null,
        heading: 0,
        satellites: null,
        speedKmh: 0,
        gpsValid: true,
        attributes: {},
      },
    }) as unknown as Record<string, unknown>;
    for (const field of ['voltage', 'internal_voltage', 'fuel_level_pct', 'odometer_km', 'signal_strength_dbm', 'ignition', 'external_power', 'sats_used', 'alt']) {
      expect(event).not.toHaveProperty(field);
    }
    // Speed is required, so a stopped vehicle still sends 0 - the one zero that is a measurement.
    expect(event.speed).toBe(0);
    expect(event.heading).toBe(0);
  });
});

describe('values the guide would refuse, or that would be wrong', () => {
  it('leaves out a reading outside the guide range rather than sending it', () => {
    const event = build({
      attributes: { externalVoltageMv: 90000, batteryVoltageMv: 20000, fuelLevelPct: 140, gsmSignal: 22, totalOdometerM: -5 },
      satellites: 90,
      heading: 400,
    });
    for (const field of ['voltage', 'internal_voltage', 'fuel_level_pct', 'signal_strength_dbm', 'odometer_km', 'sats_used', 'heading']) {
      expect(event).not.toHaveProperty(field);
    }
  });

  it('clamps speed into the guide range instead of dropping a required field', () => {
    expect(build({ speedKmh: 402 }).speed).toBe(350);
    expect(build({ speedKmh: -3 }).speed).toBe(0);
  });

  it('refuses coordinates outside WGS84', () => {
    expect(() => build({ latitude: 91 })).toThrow(ElectronPayloadError);
    expect(() => build({ longitude: -181 })).toThrow(ElectronPayloadError);
  });

  it('refuses an identifier the guide would reject', () => {
    expect(() => build({}, { imei: 'IMEI 3598 9200' })).toThrow(ElectronPayloadError);
    expect(() => build({}, { imei: 'x'.repeat(65) })).toThrow(ElectronPayloadError);
    expect(() => build({}, { imei: '' })).toThrow(ElectronPayloadError);
  });

  it('refuses a vehicle with no unit id', () => {
    expect(() => build({}, { unitId: '  ' })).toThrow(ElectronPayloadError);
  });

  it('names why it refused, so the queue row can say so', () => {
    try {
      build({ latitude: 200 });
      throw new Error('the mapper accepted coordinates outside WGS84');
    } catch (err) {
      expect(err).toBeInstanceOf(ElectronPayloadError);
      expect((err as ElectronPayloadError).reason).toBe('bad-coordinates');
    }
  });
});
