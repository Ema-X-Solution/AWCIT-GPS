import { EXTERNAL_POWER_MIN_MV, readPowerState } from '../src';

describe('readPowerState', () => {
  test('a live vehicle supply is vehicle power, with both voltages', () => {
    expect(readPowerState({ externalVoltageMv: 12400, batteryVoltageMv: 4100, batteryLevelPct: 85 })).toEqual({
      source: 'vehicle', externalVoltageV: 12.4, batteryVoltageV: 4.1, batteryLevelPct: 85,
    });
  });

  test('a 24 V truck supply is vehicle power too', () => {
    expect(readPowerState({ externalVoltageMv: 27400 }).source).toBe('vehicle');
  });

  test('a charging 12 V system reads 14.2 V, still vehicle power', () => {
    expect(readPowerState({ externalVoltageMv: 14200 }).externalVoltageV).toBeCloseTo(14.2);
  });

  test('a reported 0 means the supply is cut: the device is on its back-up cell', () => {
    expect(readPowerState({ externalVoltageMv: 0, batteryVoltageMv: 3900, batteryLevelPct: 62 })).toEqual({
      source: 'battery', externalVoltageV: 0, batteryVoltageV: 3.9, batteryLevelPct: 62,
    });
  });

  test('the voltage ramp just after a cut stays on the back-up cell', () => {
    expect(readPowerState({ externalVoltageMv: 4300 }).source).toBe('battery');
  });

  test('the threshold itself counts as vehicle power', () => {
    expect(readPowerState({ externalVoltageMv: EXTERNAL_POWER_MIN_MV }).source).toBe('vehicle');
    expect(readPowerState({ externalVoltageMv: EXTERNAL_POWER_MIN_MV - 1 }).source).toBe('battery');
  });

  test('nothing reported yet is unknown, not a guessed state', () => {
    const unknown = { source: 'unknown', externalVoltageV: null, batteryVoltageV: null, batteryLevelPct: null };
    expect(readPowerState(null)).toEqual(unknown);
    expect(readPowerState(undefined)).toEqual(unknown);
    expect(readPowerState({})).toEqual(unknown);
  });

  test('a device that only sends the battery level is unknown, not on its back-up cell', () => {
    expect(readPowerState({ batteryLevelPct: 85, io_113: 85 })).toMatchObject({ source: 'unknown', batteryLevelPct: 85 });
  });

  test('values that are not numbers are ignored', () => {
    expect(readPowerState({ externalVoltageMv: 'variable', batteryVoltageMv: true }).source).toBe('unknown');
  });
});
