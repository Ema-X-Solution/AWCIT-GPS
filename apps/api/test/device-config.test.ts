import { configProblems } from '../src/devices/device-config.logic';

/**
 * Preparing a device asks for two things and nothing else. The panel shows the platform's own wording
 * under whichever field is missing, so these checks decide where each message goes.
 */
describe('preparing a device', () => {
  it('asks for the device only', () => {
    expect(configProblems({})).toEqual({ deviceId: 'required' });
    expect(configProblems({ deviceId: '' })).toEqual({ deviceId: 'required' });
    expect(configProblems({ deviceId: 'd1' })).toEqual({});
  });

  it('accepts a configuration with no APN configuration and no APN fields', () => {
    expect(configProblems({ deviceId: 'd1', configId: '' })).toEqual({});
    expect(configProblems({ deviceId: 'd1', configId: 'stc-sa' })).toEqual({});
  });
});
